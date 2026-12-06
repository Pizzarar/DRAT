import type {
  AccountType,
  BalanceSnapshot,
  ParsedStatement,
  RawTxn,
} from '../types.js';
import { decodeInput } from './decode.js';
import { ParseError, formatValidIsoDate, parseAmountToCents } from './money.js';

interface OfxToken {
  type: 'open' | 'close' | 'self';
  tag: string;
  text: string;
  /** Offset of the tag's '<' within the tokenized body */
  offset: number;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    const mapped = NAMED_ENTITIES[entity.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

/**
 * Parses an OFX date/datetime string into ISO YYYY-MM-DD.
 * Supports:
 * - YYYYMMDD ("20260115")
 * - YYYYMMDDHHMM / YYYYMMDDHHMMSS ("20260115120000")
 * - Fractional seconds ("20260115120000.000")
 * - Timezone suffix ("20260115120000[-5:EST]", "20260115120000.000[+0:GMT]", "20260115[-8:PST]", "20260115120000Z")
 */
export function parseOfxDate(raw: string): string {
  const s = raw.trim();
  const match =
    /^(\d{4})(\d{2})(\d{2})(?:\d{2,6}(?:\.\d+)?)?(?:Z|\[[+-]?\d+(?:\.\d+)?(?::[^\]]*)?\])?$/i.exec(
      s
    );
  if (!match) {
    throw new Error(`Invalid OFX date/datetime: "${raw}"`);
  }
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  return formatValidIsoDate(year, month, day, raw);
}

function tokenizeOfxBody(body: string): OfxToken[] {
  const tokens: OfxToken[] = [];
  const len = body.length;
  let i = 0;

  while (i < len) {
    const lt = body.indexOf('<', i);
    if (lt === -1) break;

    // XML/SGML comment <!-- ... -->
    if (body.startsWith('<!--', lt)) {
      const endComment = body.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (body.startsWith('<?', lt)) {
      const endPi = body.indexOf('?>', lt + 2);
      i = endPi === -1 ? len : endPi + 2;
      continue;
    }

    // CDATA outside expected text loop
    if (body.startsWith('<![CDATA[', lt)) {
      const endCdata = body.indexOf(']]>', lt + 9);
      const cdataText =
        endCdata === -1 ? body.slice(lt + 9) : body.slice(lt + 9, endCdata);
      if (tokens.length > 0 && tokens[tokens.length - 1]!.type === 'open') {
        tokens[tokens.length - 1]!.text += cdataText;
      }
      i = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    const gt = body.indexOf('>', lt + 1);
    if (gt === -1) {
      throw new Error('Malformed OFX/QFX: unclosed "<" tag delimiter');
    }

    const rawTagContent = body.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (rawTagContent === '' || rawTagContent.startsWith('!')) {
      continue;
    }

    if (rawTagContent.startsWith('/')) {
      const tagName = rawTagContent.slice(1).trim().toUpperCase();
      tokens.push({ type: 'close', tag: tagName, text: '', offset: lt });
      continue;
    }

    const selfClosing = rawTagContent.endsWith('/');
    const cleaned = selfClosing
      ? rawTagContent.slice(0, -1).trim()
      : rawTagContent;
    const spaceIdx = cleaned.search(/\s/);
    const tagName = (
      spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx)
    ).toUpperCase();

    if (selfClosing) {
      tokens.push({ type: 'self', tag: tagName, text: '', offset: lt });
      continue;
    }

    // Collect text (including any inline CDATA or comments) until the next structural '<'
    let textBuf = '';
    while (i < len) {
      const nextLt = body.indexOf('<', i);
      if (nextLt === -1) {
        textBuf += decodeEntities(body.slice(i));
        i = len;
        break;
      }
      if (nextLt > i) {
        textBuf += decodeEntities(body.slice(i, nextLt));
      }
      if (body.startsWith('<![CDATA[', nextLt)) {
        const endCdata = body.indexOf(']]>', nextLt + 9);
        if (endCdata === -1) {
          textBuf += body.slice(nextLt + 9);
          i = len;
          break;
        }
        textBuf += body.slice(nextLt + 9, endCdata);
        i = endCdata + 3;
        continue;
      }
      if (body.startsWith('<!--', nextLt)) {
        const endComment = body.indexOf('-->', nextLt + 4);
        i = endComment === -1 ? len : endComment + 3;
        continue;
      }
      i = nextLt;
      break;
    }

    tokens.push({ type: 'open', tag: tagName, text: textBuf, offset: lt });
  }

  return tokens;
}

function mapOfxAccountType(raw: string): AccountType {
  switch (raw.trim().toUpperCase()) {
    case 'CHECKING':
      return 'checking';
    case 'SAVINGS':
      return 'savings';
    case 'MONEYMRKT':
      return 'money_market';
    case 'CREDITLINE':
      return 'credit_line';
    default:
      return 'other';
  }
}

interface PendingTrn {
  dtPosted?: string;
  dtUser?: string;
  trnAmt?: string;
  trnAmtLine?: number;
  fitId?: string;
  name?: string;
  memo?: string;
}

interface StmtCtx {
  acctId: string;
  accountType?: AccountType;
  periodStart?: string;
  periodEnd?: string;
  ledgerBalAmt?: string;
  ledgerBalLine?: number;
  ledgerBalDate?: string;
  trns: PendingTrn[];
}

export interface ParseOfxOptions {
  format?: 'ofx' | 'qfx';
  accountId?: string;
}

/**
 * Parses an OFX 1.x (SGML) or OFX 2.x (XML) or QFX file into one ParsedStatement per
 * STMTRS / CCSTMTRS response. Every txn carries the account id of its own statement.
 * Always returns at least one statement (empty if the file holds no statement responses).
 */
export function parseOfx(
  input: string | Uint8Array,
  options: ParseOfxOptions = {}
): ParsedStatement[] {
  const fullText = decodeInput(input);
  const ofxMatch = /<OFX(?:\s|>)/i.exec(fullText);
  if (!ofxMatch) {
    throw new ParseError('Invalid OFX/QFX input: missing <OFX> root element');
  }

  const body = fullText.slice(ofxMatch.index);
  const tokens = tokenizeOfxBody(body);

  // 1-based line numbers within the original file, computed lazily on error paths.
  const lineAt = (offset: number): number => {
    let line = 1;
    const end = ofxMatch.index + offset;
    for (let k = fullText.indexOf('\n'); k !== -1 && k < end; k = fullText.indexOf('\n', k + 1)) {
      line++;
    }
    return line;
  };

  const ctxs: StmtCtx[] = [];
  let ctx: StmtCtx | null = null;

  let inBankAcctFrom = false;
  let inCcAcctFrom = false;
  let inAcctTo = false;
  let inBankTranList = false;
  let inLedgerBal = false;

  let currentTrn: PendingTrn | null = null;

  const flushTrn = (): void => {
    if (currentTrn !== null && ctx !== null) {
      ctx.trns.push(currentTrn);
    }
    currentTrn = null;
  };

  const startCtx = (accountType?: AccountType): StmtCtx => {
    flushTrn();
    const c: StmtCtx = { acctId: '', trns: [] };
    if (accountType !== undefined) c.accountType = accountType;
    ctxs.push(c);
    ctx = c;
    inBankAcctFrom = false;
    inCcAcctFrom = false;
    inAcctTo = false;
    inBankTranList = false;
    inLedgerBal = false;
    return c;
  };

  const needCtx = (): StmtCtx => ctx ?? startCtx();

  for (const tok of tokens) {
    const { type, tag } = tok;
    const val = tok.text.trim();

    if (type === 'open') {
      if (tag === 'STMTRS') {
        startCtx();
      } else if (tag === 'CCSTMTRS') {
        startCtx('credit_card');
      } else if (tag === 'BANKACCTFROM') {
        needCtx();
        inBankAcctFrom = true;
        inCcAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = false;
      } else if (tag === 'CCACCTFROM') {
        needCtx().accountType = 'credit_card';
        inCcAcctFrom = true;
        inBankAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = false;
      } else if (tag === 'BANKACCTTO' || tag === 'CCACCTTO') {
        inAcctTo = true;
      } else if (tag === 'BANKTRANLIST') {
        needCtx();
        inBankAcctFrom = false;
        inCcAcctFrom = false;
        inLedgerBal = false;
        inBankTranList = true;
      } else if (tag === 'STMTTRN') {
        needCtx();
        flushTrn();
        inAcctTo = false;
        currentTrn = {};
      } else if (tag === 'LEDGERBAL') {
        needCtx();
        flushTrn();
        inBankAcctFrom = false;
        inCcAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = true;
      } else if (tag === 'AVAILBAL') {
        flushTrn();
        inBankAcctFrom = false;
        inCcAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = false;
      } else if (currentTrn !== null) {
        const t: PendingTrn = currentTrn;
        if (!inAcctTo) {
          if (tag === 'DTPOSTED' && val !== '') {
            t.dtPosted = val;
          } else if (tag === 'DTUSER' && val !== '') {
            t.dtUser = val;
          } else if (tag === 'TRNAMT' && val !== '') {
            t.trnAmt = val;
            t.trnAmtLine = lineAt(tok.offset);
          } else if (tag === 'FITID' && val !== '') {
            t.fitId = val;
          } else if (tag === 'NAME' && val !== '' && t.name === undefined) {
            t.name = val;
          } else if (tag === 'MEMO' && val !== '') {
            t.memo = t.memo !== undefined ? `${t.memo} ${val}` : val;
          }
        }
      } else if (ctx !== null) {
        const c: StmtCtx = ctx;
        if (inBankAcctFrom && !inAcctTo) {
          if (tag === 'ACCTID' && val !== '') {
            c.acctId = val;
          } else if (tag === 'ACCTTYPE' && val !== '') {
            c.accountType = mapOfxAccountType(val);
          }
        } else if (inCcAcctFrom && !inAcctTo) {
          if (tag === 'ACCTID' && val !== '') {
            c.acctId = val;
          }
        } else if (inBankTranList) {
          if (tag === 'DTSTART' && val !== '') {
            c.periodStart = parseOfxDate(val);
          } else if (tag === 'DTEND' && val !== '') {
            c.periodEnd = parseOfxDate(val);
          }
        } else if (inLedgerBal) {
          if (tag === 'BALAMT' && val !== '') {
            c.ledgerBalAmt = val;
            c.ledgerBalLine = lineAt(tok.offset);
          } else if (tag === 'DTASOF' && val !== '') {
            c.ledgerBalDate = val;
          }
        }
      }
    } else if (type === 'close') {
      if (tag === 'STMTRS' || tag === 'CCSTMTRS') {
        flushTrn();
        ctx = null;
        inBankAcctFrom = false;
        inCcAcctFrom = false;
        inAcctTo = false;
        inBankTranList = false;
        inLedgerBal = false;
      } else if (tag === 'BANKACCTFROM') {
        inBankAcctFrom = false;
      } else if (tag === 'CCACCTFROM') {
        inCcAcctFrom = false;
      } else if (tag === 'BANKACCTTO' || tag === 'CCACCTTO') {
        inAcctTo = false;
      } else if (tag === 'STMTTRN') {
        flushTrn();
        inAcctTo = false;
      } else if (tag === 'BANKTRANLIST') {
        flushTrn();
        inBankTranList = false;
      } else if (tag === 'LEDGERBAL') {
        inLedgerBal = false;
      }
    }
  }

  flushTrn();

  if (ctxs.length === 0) {
    ctxs.push({ acctId: '', trns: [] });
  }

  return ctxs.map((c, stmtIdx) => {
    const accountId = c.acctId || options.accountId || '';
    const where = ctxs.length > 1 ? `statement #${stmtIdx + 1}, ` : '';

    const txns: RawTxn[] = c.trns.map((raw, idx) => {
      const rawDate = raw.dtPosted ?? raw.dtUser;
      if (!rawDate) {
        throw new ParseError(`OFX ${where}STMTTRN #${idx + 1} is missing DTPOSTED`);
      }
      if (raw.trnAmt === undefined) {
        throw new ParseError(`OFX ${where}STMTTRN #${idx + 1} is missing TRNAMT`);
      }
      const txn: RawTxn = {
        accountId,
        date: parseOfxDate(rawDate),
        amountCents: parseAmountToCents(raw.trnAmt, `line ${raw.trnAmtLine ?? '?'}`),
        payee: raw.name ?? '',
        memo: raw.memo ?? '',
      };
      if (raw.fitId !== undefined && raw.fitId !== '') {
        txn.fitid = raw.fitId;
      }
      return txn;
    });

    let closingBalance: BalanceSnapshot | undefined;
    if (c.ledgerBalAmt !== undefined) {
      const balDate =
        c.ledgerBalDate !== undefined ? parseOfxDate(c.ledgerBalDate) : c.periodEnd;
      if (balDate !== undefined) {
        closingBalance = {
          amountCents: parseAmountToCents(
            c.ledgerBalAmt,
            `line ${c.ledgerBalLine ?? '?'}`
          ),
          date: balDate,
        };
      }
    }

    const statement: ParsedStatement = {
      format: options.format ?? 'ofx',
      accountId,
      txns,
      rowsSeen: c.trns.length,
    };
    if (c.accountType !== undefined) statement.accountType = c.accountType;
    if (c.periodStart !== undefined) statement.periodStart = c.periodStart;
    if (c.periodEnd !== undefined) statement.periodEnd = c.periodEnd;
    if (closingBalance !== undefined) statement.closingBalance = closingBalance;
    return statement;
  });
}
