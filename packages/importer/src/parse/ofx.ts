import type {
  AccountType,
  BalanceSnapshot,
  ParsedStatement,
  RawTxn,
} from '../types.js';
import { decodeInput } from './decode.js';
import { formatValidIsoDate, parseAmountToCents } from './money.js';

interface OfxToken {
  type: 'open' | 'close' | 'self';
  tag: string;
  text: string;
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
      tokens.push({ type: 'close', tag: tagName, text: '' });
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
      tokens.push({ type: 'self', tag: tagName, text: '' });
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

    tokens.push({ type: 'open', tag: tagName, text: textBuf });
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
  fitId?: string;
  name?: string;
  memo?: string;
}

export interface ParseOfxOptions {
  format?: 'ofx' | 'qfx';
  accountId?: string;
}

/**
 * Parses an OFX 1.x (SGML) or OFX 2.x (XML) or QFX statement into a ParsedStatement.
 */
export function parseOfx(
  input: string | Uint8Array,
  options: ParseOfxOptions = {}
): ParsedStatement {
  const fullText = decodeInput(input);
  const ofxMatch = /<OFX(?:\s|>)/i.exec(fullText);
  if (!ofxMatch) {
    throw new Error('Invalid OFX/QFX input: missing <OFX> root element');
  }

  const body = fullText.slice(ofxMatch.index);
  const tokens = tokenizeOfxBody(body);

  let parsedAcctId = '';
  let accountType: AccountType | undefined;
  let periodStart: string | undefined;
  let periodEnd: string | undefined;
  let ledgerBalAmt: string | undefined;
  let ledgerBalDate: string | undefined;

  let inBankAcctFrom = false;
  let inCcAcctFrom = false;
  let inAcctTo = false;
  let inBankTranList = false;
  let inLedgerBal = false;

  let currentTrn: PendingTrn | null = null;
  const rawTrns: PendingTrn[] = [];

  const flushTrn = (): void => {
    if (currentTrn !== null) {
      rawTrns.push(currentTrn);
      currentTrn = null;
    }
  };

  for (const tok of tokens) {
    const { type, tag } = tok;
    const val = tok.text.trim();

    if (type === 'open') {
      if (tag === 'CCSTMTRS') {
        accountType = 'credit_card';
      } else if (tag === 'BANKACCTFROM') {
        inBankAcctFrom = true;
        inCcAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = false;
      } else if (tag === 'CCACCTFROM') {
        inCcAcctFrom = true;
        inBankAcctFrom = false;
        inBankTranList = false;
        inLedgerBal = false;
        accountType = 'credit_card';
      } else if (tag === 'BANKACCTTO' || tag === 'CCACCTTO') {
        inAcctTo = true;
      } else if (tag === 'BANKTRANLIST') {
        inBankAcctFrom = false;
        inCcAcctFrom = false;
        inLedgerBal = false;
        inBankTranList = true;
      } else if (tag === 'STMTTRN') {
        flushTrn();
        inAcctTo = false;
        currentTrn = {};
      } else if (tag === 'LEDGERBAL') {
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
        if (!inAcctTo) {
          if (tag === 'DTPOSTED' && val !== '') {
            currentTrn.dtPosted = val;
          } else if (tag === 'DTUSER' && val !== '') {
            currentTrn.dtUser = val;
          } else if (tag === 'TRNAMT' && val !== '') {
            currentTrn.trnAmt = val;
          } else if (tag === 'FITID' && val !== '') {
            currentTrn.fitId = val;
          } else if (tag === 'NAME' && val !== '' && currentTrn.name === undefined) {
            currentTrn.name = val;
          } else if (tag === 'MEMO' && val !== '') {
            currentTrn.memo =
              currentTrn.memo !== undefined ? `${currentTrn.memo} ${val}` : val;
          }
        }
      } else if (inBankAcctFrom && !inAcctTo) {
        if (tag === 'ACCTID' && val !== '') {
          parsedAcctId = val;
        } else if (tag === 'ACCTTYPE' && val !== '') {
          accountType = mapOfxAccountType(val);
        }
      } else if (inCcAcctFrom && !inAcctTo) {
        if (tag === 'ACCTID' && val !== '') {
          parsedAcctId = val;
        }
      } else if (inBankTranList) {
        if (tag === 'DTSTART' && val !== '') {
          periodStart = parseOfxDate(val);
        } else if (tag === 'DTEND' && val !== '') {
          periodEnd = parseOfxDate(val);
        }
      } else if (inLedgerBal) {
        if (tag === 'BALAMT' && val !== '') {
          ledgerBalAmt = val;
        } else if (tag === 'DTASOF' && val !== '') {
          ledgerBalDate = val;
        }
      }
    } else if (type === 'close') {
      if (tag === 'BANKACCTFROM') {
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

  const accountId = parsedAcctId || options.accountId || '';

  const txns: RawTxn[] = rawTrns.map((raw, idx) => {
    const rawDate = raw.dtPosted ?? raw.dtUser;
    if (!rawDate) {
      throw new Error(`OFX STMTTRN #${idx + 1} is missing DTPOSTED`);
    }
    if (raw.trnAmt === undefined) {
      throw new Error(`OFX STMTTRN #${idx + 1} is missing TRNAMT`);
    }
    const txn: RawTxn = {
      accountId,
      date: parseOfxDate(rawDate),
      amountCents: parseAmountToCents(raw.trnAmt, 'ofx'),
      payee: raw.name ?? '',
      memo: raw.memo ?? '',
    };
    if (raw.fitId !== undefined && raw.fitId !== '') {
      txn.fitid = raw.fitId;
    }
    return txn;
  });

  let closingBalance: BalanceSnapshot | undefined;
  if (ledgerBalAmt !== undefined) {
    const balDate =
      ledgerBalDate !== undefined ? parseOfxDate(ledgerBalDate) : periodEnd;
    if (balDate !== undefined) {
      closingBalance = {
        amountCents: parseAmountToCents(ledgerBalAmt, 'ofx'),
        date: balDate,
      };
    }
  }

  const statement: ParsedStatement = {
    format: options.format ?? 'ofx',
    accountId,
    txns,
    rowsSeen: rawTrns.length,
  };

  if (accountType !== undefined) {
    statement.accountType = accountType;
  }
  if (periodStart !== undefined) {
    statement.periodStart = periodStart;
  }
  if (periodEnd !== undefined) {
    statement.periodEnd = periodEnd;
  }
  if (closingBalance !== undefined) {
    statement.closingBalance = closingBalance;
  }

  return statement;
}
