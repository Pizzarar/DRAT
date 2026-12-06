"""Renderers: OFX SGML 1.x, OFX XML 2.x, QFX, and three CSV dialects. ASCII only, \\n newlines."""
import csv
import datetime as dt
import io

from generate import ANCHOR, ACCOUNTS, crc_ref

D = dt.date


def money(c):
    s = "-" if c < 0 else ""
    c = abs(c)
    return "%s%d.%02d" % (s, c // 100, c % 100)


def tz(d):
    for a, b in ((D(2025, 3, 9), D(2025, 11, 2)), (D(2026, 3, 8), D(2026, 11, 1))):
        if a <= d < b:
            return "-4:EDT"
    return "-5:EST"


def dtposted(t):
    d = t["date"]
    n = int(t["id"].split("-")[1]) % 4
    ds = d.strftime("%Y%m%d")
    if n == 0:
        return ds
    if n == 1:
        return ds + "120000"
    if n == 2:
        return ds + "120000.000"
    return "%s120000.000[%s]" % (ds, tz(d))


def trntype(t):
    k = t["kind"]
    if k == "income":
        return "DIRECTDEP"
    if k == "interest":
        return "INT"
    if k == "fee":
        return "FEE"
    if k == "transfer":
        return "XFER"
    if k == "debt_payment":
        return "PAYMENT"
    return "DEBIT" if t["amt"] < 0 else "CREDIT"


def esc(v):
    return v.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def render_tree(node, xml, depth=0):
    tag, val = node
    pad = "  " * depth if xml else ""
    if isinstance(val, list):
        out = [pad + "<%s>" % tag]
        for c in val:
            out += render_tree(c, xml, depth + 1)
        out.append(pad + "</%s>" % tag)
        return out
    if xml:
        return [pad + "<%s>%s</%s>" % (tag, esc(val), tag)]
    return ["<%s>%s" % (tag, esc(val))]


def ofx_tree(st, flavor):
    acct = next(a for a in ACCOUNTS if a["id"] == st["account"])
    xml = flavor == "xml"
    tzs = tz(ANCHOR)
    server = "20261201120000.000[%s]" % tzs if flavor != "sgml" else "20261201120000"
    sonrs = [("STATUS", [("CODE", "0"), ("SEVERITY", "INFO")]), ("DTSERVER", server), ("LANGUAGE", "ENG")]
    if flavor == "qfx":
        sonrs += [("FI", [("ORG", "Harborview Credit Union"), ("FID", "99001")]),
                  ("INTU.BID", "99001"), ("INTU.USERID", "synthuser")]
    if flavor == "sgml":
        start = st["start"].strftime("%Y%m%d") + "000000"
        end = st["end"].strftime("%Y%m%d") + "235959"
    else:
        start = "%s120000.000[%s]" % (st["start"].strftime("%Y%m%d"), tz(st["start"]))
        end = "%s120000.000[%s]" % (st["end"].strftime("%Y%m%d"), tz(st["end"]))
    trns = []
    for t in st["txns"]:
        trns.append(("STMTTRN", [("TRNTYPE", trntype(t)), ("DTPOSTED", dtposted(t)),
                                 ("TRNAMT", money(t["amt"])), ("FITID", t["fitid"]),
                                 ("NAME", t["payee"]), ("MEMO", t["memo"])]))
    tranlist = ("BANKTRANLIST", [("DTSTART", start), ("DTEND", end)] + trns)
    ledger = ("LEDGERBAL", [("BALAMT", money(st["closing"])), ("DTASOF", end)])
    status = ("STATUS", [("CODE", "0"), ("SEVERITY", "INFO")])
    if acct["type"] == "credit_card":
        avail = ("AVAILBAL", [("BALAMT", money(acct["limit"] + st["closing"])), ("DTASOF", end)])
        body = ("CREDITCARDMSGSRSV1", [("CCSTMTTRNRS", [
            ("TRNUID", "1"), status,
            ("CCSTMTRS", [("CURDEF", "USD"), ("CCACCTFROM", [("ACCTID", acct["masked"])]),
                          tranlist, ledger, avail])])])
    else:
        avail = ("AVAILBAL", [("BALAMT", money(st["closing"])), ("DTASOF", end)])
        body = ("BANKMSGSRSV1", [("STMTTRNRS", [
            ("TRNUID", "1"), status,
            ("STMTRS", [("CURDEF", "USD"),
                        ("BANKACCTFROM", [("BANKID", acct["bankId"]), ("ACCTID", acct["masked"]),
                                          ("ACCTTYPE", "SAVINGS" if acct["type"] == "savings" else "CHECKING")]),
                        tranlist, ledger, avail])])])
    return ("OFX", [("SIGNONMSGSRSV1", [("SONRS", sonrs)]), body]), xml


def render_ofx(st):
    flavor = {"ofx-sgml": "sgml", "ofx-xml": "xml", "qfx": "qfx"}[st["format"]]
    tree, xml = ofx_tree(st, flavor)
    if xml:
        head = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
                '<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>']
    else:
        head = ["OFXHEADER:100", "DATA:OFXSGML", "VERSION:102", "SECURITY:NONE", "ENCODING:USASCII",
                "CHARSET:1252", "COMPRESSION:NONE", "OLDFILEUID:NONE", "NEWFILEUID:NONE", ""]
    return "\n".join(head + render_tree(tree, xml)) + "\n"


def _csv(rows):
    buf = io.StringIO(newline="")
    w = csv.writer(buf, lineterminator="\n")
    for r in rows:
        w.writerow(r)
    return buf.getvalue()


def render_csv(st):
    f = st["format"]
    txns = st["txns"]
    if f == "csv-dialect1":
        rows = [["Date", "Description", "Amount"]]
        for t in txns:
            rows.append([t["date"].strftime("%m/%d/%Y"), t["payee"], money(t["amt"])])
    elif f == "csv-dialect2":
        rows = [["Date", "Description", "Debit", "Credit", "Balance"]]
        for t in txns:
            rows.append([t["date"].isoformat(), t["payee"],
                         money(-t["amt"]) if t["amt"] < 0 else "",
                         money(t["amt"]) if t["amt"] > 0 else "", money(t["bal"])])
    else:  # dialect 3: card export, charges POSITIVE, newest first, unknown header
        rows = [["Trans Date", "Post Date", "Merchant Name", "Amt", "Ref"]]
        for t in sorted(txns, key=lambda t: (t["date"], t["order"]), reverse=True):
            tdate = t["date"] - dt.timedelta(days=int(t["id"].split("-")[1]) % 3)
            rows.append([tdate.strftime("%m/%d/%Y"), t["date"].strftime("%m/%d/%Y"), t["payee"],
                         money(-t["amt"]), "R" + crc_ref(t["id"])])
    return _csv(rows)


def render(st):
    return render_csv(st) if st["format"].startswith("csv") else render_ofx(st)
