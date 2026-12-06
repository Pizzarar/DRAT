"""Ledger + truth generation. Pure, seeded, stdlib only. Never reads the clock."""
import calendar
import re
import datetime as dt
import statistics
import zlib

D = dt.date
OFX_NAME_MAX = 32               # OFX <NAME> is 32 chars; real banks truncate
ANCHOR = D(2026, 12, 1)          # fixed "today" for all generated data
N_MONTHS = 13                    # Nov 2025 .. Nov 2026 (13 so a yearly bill hits twice)
DATA_END = D(2026, 11, 30)

CATEGORIES = [
    "groceries", "dining", "transport", "fuel", "utilities", "rent",
    "subscriptions", "shopping", "health", "entertainment", "travel",
    "insurance", "phone_internet", "fees", "income", "transfer", "debt_payment",
]

ACCOUNTS = [
    dict(id="chk", name="Harborview Checking", type="checking", masked="XXXXXX6021",
         bankId="999000111", opening=400000, limit=None),
    dict(id="sav", name="Harborview Savings", type="savings", masked="XXXXXX6104",
         bankId="999000111", opening=250000, limit=None),
    dict(id="cca", name="Juniper Rewards Visa", type="credit_card", masked="XXXXXXXXXXXX5512",
         bankId=None, opening=-42000, limit=800000),
    dict(id="ccb", name="Lumen Store Card", type="credit_card", masked="XXXXXXXXXXXX7730",
         bankId=None, opening=0, limit=300000),
]

# (format, extension) per account / month index
OVERLAP = dict(account="chk", start=D(2026, 2, 15), end=D(2026, 3, 15))
HIDDEN_FEE = dict(date=D(2026, 4, 9), amount=-1500, payee="WIRE FEE")


def fmt_for(acct, i):
    if acct == "chk":
        return ("ofx-sgml", "ofx") if i <= 6 else ("csv-dialect2", "csv")
    if acct == "sav":
        return ("qfx", "qfx") if i <= 6 else ("csv-dialect1", "csv")
    if acct == "cca":
        return ("ofx-xml", "ofx") if i % 2 == 0 else ("ofx-sgml", "ofx")
    return ("csv-dialect3", "csv")


class RNG:
    def __init__(self, seed):
        import random
        self.r = random.Random(seed)

    def ri(self, a, b):
        return a + int(self.r.random() * (b - a + 1))

    def chance(self, p):
        return self.r.random() < p

    def pick(self, seq):
        return seq[self.ri(0, len(seq) - 1)]


def ym(i):
    t = 2025 * 12 + 10 + i
    return t // 12, t % 12 + 1


def month_bounds(i):
    y, m = ym(i)
    return D(y, m, 1), D(y, m, calendar.monthrange(y, m)[1])


def clip(y, m, d):
    return D(y, m, min(d, calendar.monthrange(y, m)[1]))


def add_months(d, n):
    t = d.year * 12 + d.month - 1 + n
    return clip(t // 12, t % 12 + 1, d.day)


# --------------------------------------------------------------------------
# merchantKey: generic normalization of the payee string AS WRITTEN in the statement file.
# --------------------------------------------------------------------------
CITIES = "seattle|tacoma|portland|boise"
_PREFIX = re.compile(r"^(?:pos debit \d{4}\s+|(?:sq|tst|paypal)\s*\*\s*)")


def merchant_key(raw):
    s = raw.lower()
    s = _PREFIX.sub("", s)                          # POS DEBIT <pin>, SQ *, TST*, PAYPAL *
    s = re.sub(r"\s*\*\S*", "", s)                  # remaining *ref tails (AMZN Mktp US*2K3L41, UBER *TRIP)
    s = re.sub(r"#\d+", " ", s)                     # store numbers
    s = re.sub(r"\b\d{3,}\b", " ", s)               # long digit runs (store ids, ticket numbers, last-4)
    s = s.replace("'", "")
    s = re.sub(r"\.(?:com|net|org)\b", " ", s)      # domain suffix
    s = re.sub(r"[^a-z0-9 ]", " ", s)               # remaining punctuation
    s = " ".join(s.split())
    s = re.sub(r"\s(?:%s)(?:\s(?:wa|or|id))?$" % CITIES, "", s)   # trailing CITY [ST]
    return s


# --------------------------------------------------------------------------
# Merchants. Payees look like real statement lines: national brands, plus local businesses whose
# names carry the usual category signal, plus a few unknown locals with none (dcat=None).
# forms: 'chk' (CSV-era bank-account style, POS DEBIT prefix), optional 'chko' (OFX-era checking),
# 'cc' (card style); {s} = store/ref pick, {pin} = 4 digits.  dcat = what a reasonable GENERIC
# rule set should return (defaults to cat; None = unknown merchant, nothing to go on).
# The set of RNG draws per txn is unchanged from the original generator (structure is identical).
# --------------------------------------------------------------------------
SAME = object()


def M(display, cat, accts, forms, stores, lo, hi, rate, dcat=SAME):
    return dict(display=display, cat=cat, accts=accts, forms=forms, stores=stores, lo=lo, hi=hi,
                rate=rate, dcat=cat if dcat is SAME else dcat)


POOL = [
    M("Safeway", "groceries", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} SAFEWAY #{s} SEATTLE WA", "chko": "SAFEWAY #{s} SEATTLE WA",
       "cc": "SAFEWAY #{s} SEATTLE WA"}, ["1234", "1236"], 2200, 14500, 3.0),
    M("Trader Joe's", "groceries", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} TRADER JOE'S #{s} TACOMA WA", "chko": "TRADER JOE'S #{s} TACOMA",
       "cc": "TRADER JOE'S #{s} TACOMA WA"}, ["0552"], 1800, 9800, 1.5),
    M("Blue Fern Cafe", "dining", ["chk", "cca"],
      {"chk": "SQ *BLUE FERN CAFE PORTLAND OR", "cc": "SQ *BLUE FERN CAFE PORTLAND OR"},
      ["0042"], 450, 2100, 2.5),
    M("Chipotle", "dining", ["cca"], {"cc": "CHIPOTLE {s}"}, ["1187"], 900, 2600, 1.5),
    M("The Gilded Fork", "dining", ["cca"],
      {"cc": 'THE "GILDED" FORK {s} PORTLAND OR'}, ["0098"], 3800, 9500, 0.6, dcat=None),
    M("Main St Pizza", "dining", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} MAIN ST PIZZA #{s} TACOMA WA", "chko": "MAIN ST PIZZA #{s} TACOMA WA",
       "cc": "MAIN ST PIZZA #{s} TACOMA WA"}, ["0220"], 1500, 4200, 1.0),
    M("Shell Oil", "fuel", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} SHELL OIL {s} TACOMA WA", "chko": "SHELL OIL {s} TACOMA",
       "cc": "SHELL OIL {s} TACOMA WA"}, ["57444", "57446"], 2800, 6800, 3.0),
    M("Uber", "transport", ["chk", "cca"],
      {"chk": "UBER *TRIP", "cc": "UBER *TRIP"}, ["0"], 275, 3000, 1.2),
    M("CVS Pharmacy", "health", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} CVS/PHARMACY #{s} SEATTLE WA", "chko": "CVS/PHARMACY #{s} SEATTLE",
       "cc": "CVS/PHARMACY #{s} SEATTLE WA"}, ["08812"], 600, 4800, 1.0),
    M("Regal Cinemas", "entertainment", ["cca"],
      {"cc": "REGAL CINEMAS #{s} PORTLAND"}, ["0008"], 1200, 3600, 0.8),
    M("Ravenwood LLC", "entertainment", ["cca"], {"cc": "PAYPAL *RAVENWOOD LLC"}, ["0"], 499, 5999, 0.4,
      dcat=None),
    M("Target", "shopping", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} TARGET {s} SEATTLE WA", "chko": "TARGET {s} SEATTLE WA",
       "cc": "TARGET {s} SEATTLE WA"}, ["00027394"], 1500, 18000, 1.2),
    M("Amazon", "shopping", ["cca", "ccb"],
      {"cc": "AMZN Mktp US*{s}"}, ["2K3L41", "7H9QZ0", "1B4X88"], 2500, 12000, 0.6),
    M("Home Depot", "shopping", ["cca", "ccb"],
      {"cc": "THE HOME DEPOT #{s} TACOMA WA"}, ["0631"], 800, 9000, 0.7),
    M("Rainy Day Books", "shopping", ["cca"],
      {"cc": "RAINY DAY BOOKS #{s} SEATTLE"}, ["0019"], 900, 4500, 0.5),
    M("Hampton Inn", "travel", ["cca"],
      {"cc": "HAMPTON INN {s} BOISE ID"}, ["0884"], 11000, 24000, 0.15),
    M("Delta Air Lines", "travel", ["cca"],
      {"cc": "DELTA AIR LINES 0062345678901"}, ["0"], 18000, 52000, 0.15),
    M("Riverside Dental Group", "health", ["chk"],
      {"chk": "RIVERSIDE DENTAL GROUP"}, ["0"], 4000, 25000, 0.0),   # fixed hits, see decoys
    M("Atm Fee Non-Network", "fees", ["chk"],
      {"chk": "ATM FEE NON-NETWORK"}, ["0"], 350, 350, 0.3),
]
POOL_BY_NAME = {m["display"]: m for m in POOL}

# Recurring series: payee is constant per series (store/ref baked in) so one merchantKey results.
SERIES = [
    dict(display="Maplewood Properties Rent", payee="MAPLEWOOD PROPERTIES RENT", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="rent", base=145000, drift=0.0, day=1, jitter=0),
    dict(display="Puget Sound Energy", payee="PUGET SOUND ENERGY AUTOPAY", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="utilities", base=9400, drift=0.08, day=12, jitter=0),
    dict(display="Comcast Cable", payee="COMCAST CABLE", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="phone_internet", base=6999, drift=0.0, day=18, jitter=0),
    dict(display="Halcyon Logistics Payroll", payee="HALCYON LOGISTICS PAYROLL", memo="Direct deposit",
         acct="chk", cadence="biweekly", kind="income", cat="income", base=185000, drift=0.0,
         start=D(2025, 11, 7)),
    dict(display="NW Natural Gas", payee="NW NATURAL GAS", memo="ACH debit",
         acct="chk", cadence="quarterly", kind="bill", cat="utilities", base=8800, drift=0.05, day=20,
         months=(1, 4, 7, 10)),
    dict(display="Progressive Insurance", payee="PROGRESSIVE INSURANCE ANNUAL", memo="ACH debit",
         acct="chk", cadence="yearly", kind="bill", cat="insurance", base=58400, drift=0.0,
         dates=(D(2025, 11, 14), D(2026, 11, 14))),
    dict(display="Netflix", payee="NETFLIX.COM", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="entertainment", base=1599, drift=0.0,
         day=8, jitter=1),
    dict(display="Verizon Wireless", payee="VERIZON WRLS", memo="Card purchase",
         acct="cca", cadence="monthly", kind="bill", cat="phone_internet", base=4500, drift=0.0,
         day=21, jitter=0),
    dict(display="New York Times", payee="NYTIMES*DIGITAL", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="subscriptions", base=1000, drift=0.0,
         day=22, jitter=0),
    dict(display="Google One", payee="GOOGLE *GOOGLE ONE", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="subscriptions", base=299, drift=0.0,
         day=3, jitter=0),
    dict(display="Whole Foods", payee="WHOLE FOODS MKT #10234", memo="Card purchase",
         acct="cca", cadence="weekly", kind="subscription", cat="groceries", base=3200, drift=0.05,
         start=D(2025, 11, 1)),
    dict(display="Spotify", payee="SPOTIFY USA", memo="Card purchase",
         acct="ccb", cadence="monthly", kind="subscription", cat="entertainment", base=1099, drift=0.0,
         day=14, jitter=0),
    dict(display="Planet Fitness", payee="PLANET FITNESS #0188", memo="Card purchase",
         acct="ccb", cadence="monthly", kind="subscription", cat="health", base=3500, drift=0.0,
         day=9, jitter=0),
]

# decoy keys are computed from the payee strings (merchant_key), see DECOYS below.
DECOYS = [
    dict(merchantKey=merchant_key("ARCHWAY TAX PREP"), accountId="chk",
         reason="only two hits (monthly cadence needs >=3)"),
    dict(merchantKey=merchant_key("INTEREST PAID"), accountId="sav",
         reason="monthly cadence but amounts vary far beyond +-10%"),
    dict(merchantKey=merchant_key("RIVERSIDE DENTAL GROUP"), accountId="chk",
         reason="two hits ~6 months apart (unsupported semiannual cadence)"),
    dict(merchantKey=merchant_key("SQ *BLUE FERN CAFE PORTLAND OR"), accountId="cca",
         reason="frequent but irregular dates and amounts"),
    dict(merchantKey=merchant_key("SHELL OIL 57444 TACOMA WA"), accountId="chk",
         reason="frequent but irregular dates and amounts"),
    dict(merchantKey=merchant_key("PAYMENT TO JUNIPER VISA 5512"), accountId="chk",
         reason="monthly debt payment but amount = prior statement balance (varies >10%)"),
]


def cents(x):
    return int(round(x))


def build(seed):
    r = RNG(seed)
    txns = []

    def add(acct, date, amt, payee, memo, display, cat, kind, series=None, hidden=False, dcat=SAME):
        t = dict(acct=acct, date=date, amt=amt, payee=payee, memo=memo, display=display,
                 cat=cat, dcat=cat if dcat is SAME else dcat, kind=kind, series=series, hidden=hidden,
                 order=len(txns), dup=None)
        txns.append(t)
        return t

    # ---- recurring series ------------------------------------------------
    series_txns = {}
    for sp in SERIES:
        sid = "%s:%s:%s" % (sp["acct"], sp["display"].lower(), sp["cadence"])
        dates = []
        if sp["cadence"] in ("monthly", "quarterly"):
            idxs = sp.get("months", range(N_MONTHS))
            for i in idxs:
                y, m = ym(i)
                d = clip(y, m, sp["day"])
                if sp.get("jitter"):
                    d += dt.timedelta(days=r.ri(0, sp["jitter"]))
                dates.append(d)
        elif sp["cadence"] in ("weekly", "biweekly"):
            step = 7 if sp["cadence"] == "weekly" else 14
            d = sp["start"]
            while d <= DATA_END:
                dates.append(d)
                d += dt.timedelta(days=step)
        else:
            dates = list(sp["dates"])
        out = []
        for d in dates:
            if d > DATA_END:
                continue
            base = sp["base"]
            amt = cents(base * (1 + sp["drift"] * (2 * r.r.random() - 1))) if sp["drift"] else base
            if sp["kind"] != "income":
                amt = -abs(amt)
            t = add(sp["acct"], d, amt, sp["payee"], sp["memo"], sp["display"], sp["cat"], sp["kind"], series=sid)
            out.append(t)
        series_txns[sid] = (sp, out)

    # ---- discretionary spend --------------------------------------------
    for i in range(N_MONTHS):
        s, e = month_bounds(i)
        for acct in ("chk", "cca", "ccb"):
            for m in POOL:
                if acct not in m["accts"]:
                    continue
                n = int(m["rate"]) + (1 if r.chance(m["rate"] - int(m["rate"])) else 0)
                for _ in range(n):
                    day = r.ri(1, e.day)
                    amt = -r.ri(m["lo"], m["hi"])
                    form = m["forms"]["cc"] if acct != "chk" else m["forms"].get("chko") \
                        if D(s.year, s.month, 1) < D(2026, 6, 1) and "chko" in m["forms"] else m["forms"]["chk"]
                    payee = form.replace("{s}", r.pick(m["stores"])).replace("{pin}", "%04d" % r.ri(1000, 9999))
                    memo = "POS purchase" if acct == "chk" else "Card purchase"
                    kind = "fee" if m["cat"] == "fees" else "purchase"
                    add(acct, D(s.year, s.month, day), amt, payee, memo, m["display"], m["cat"], kind,
                        dcat=m["dcat"])

    # fixed-date one-offs: decoys, refund, big promo purchase
    dental = POOL_BY_NAME["Riverside Dental Group"]
    add("chk", D(2026, 1, 20), -8000, "RIVERSIDE DENTAL GROUP", "POS purchase", dental["display"], "health", "purchase")
    add("chk", D(2026, 7, 20), -8000, "RIVERSIDE DENTAL GROUP", "POS purchase", dental["display"], "health", "purchase")
    add("chk", D(2026, 2, 3), -12000, "ARCHWAY TAX PREP", "POS purchase", "Archway Tax Prep", "fees", "purchase",
        dcat=None)
    add("chk", D(2026, 3, 3), -8500, "ARCHWAY TAX PREP", "POS purchase", "Archway Tax Prep", "fees", "purchase",
        dcat=None)
    add("cca", D(2026, 5, 17), 4599, "TARGET 00027394 SEATTLE WA", "Card refund", "Target", "shopping", "refund")
    promo = add("ccb", D(2026, 1, 10), -120000, "ASHLEY FURNITURE, SEATTLE WA", "Card purchase",
                "Ashley Furniture", "shopping", "purchase")
    add("chk", HIDDEN_FEE["date"], HIDDEN_FEE["amount"], HIDDEN_FEE["payee"], "Fee", "Wire Fee", "fees", "fee",
        hidden=True)

    # same-day identical duplicate charges (both are real)
    dup_groups = []
    for acct, d, amt, payee, disp, cat, memo in [
        ("chk", D(2026, 2, 24), -1450, "SQ *BLUE FERN CAFE PORTLAND OR", "Blue Fern Cafe", "dining", "POS purchase"),
        ("cca", D(2026, 6, 13), -1275, "CHIPOTLE 1187", "Chipotle", "dining", "Card purchase"),
        ("chk", D(2026, 9, 10), -4200, "POS DEBIT 5521 SHELL OIL 57444 TACOMA WA", "Shell Oil", "fuel", "POS purchase"),
        ("ccb", D(2026, 8, 22), -3380, "TRADER JOE'S #0552 TACOMA WA", "Trader Joe's", "groceries", "Card purchase"),
    ]:
        pair = [add(acct, d, amt, payee, memo, disp, cat, "purchase") for _ in range(2)]
        for p in pair:
            p["dup"] = len(dup_groups)
        dup_groups.append(pair)

    # ---- transfers chk <-> sav and card payments --------------------------
    pairs = []  # (from_txn, to_txn, kind)
    for i in range(N_MONTHS):
        y, m = ym(i)
        d = clip(y, m, r.ri(3, 6))
        off = r.ri(0, 3)
        reverse = i in (4, 8, 11)
        amt = 15000 if reverse else r.pick([20000, 25000, 30000, 40000])
        if not reverse:
            a = add("chk", d, -amt, "ONLINE TRANSFER TO SAVINGS 6104", "Internal transfer",
                    "Online Transfer to Savings", "transfer", "transfer")
            b = add("sav", d + dt.timedelta(days=off), amt, "TRANSFER FROM CHECKING 6021",
                    "Internal transfer", "Transfer from Checking", "transfer", "transfer")
        else:
            a = add("sav", d, -amt, "TRANSFER TO CHECKING 6021", "Internal transfer",
                    "Transfer to Checking", "transfer", "transfer")
            b = add("chk", d + dt.timedelta(days=off), amt, "ONLINE TRANSFER FROM SAVINGS 6104",
                    "Internal transfer", "Online Transfer from Savings", "transfer", "transfer")
        pairs.append((a, b, "transfer"))
        s, e = month_bounds(i)
        add("sav", e, r.ri(150, 900), "INTEREST PAID", "Interest", "Interest Paid", "income", "interest")

    # card A payments: full prior-month net charges (first pays the opening balance)
    for i in range(N_MONTHS):
        if i == 0:
            amt = 42000
        else:
            ps, pe = month_bounds(i - 1)
            net = sum(t["amt"] for t in txns
                      if t["acct"] == "cca" and ps <= t["date"] <= pe and t["kind"] != "debt_payment")
            amt = -net
        y, m = ym(i)
        d = clip(y, m, r.ri(5, 8))
        off = r.ri(0, 3)
        a = add("chk", d, -amt, "PAYMENT TO JUNIPER VISA 5512", "Online payment", "Payment to Juniper Visa",
                "debt_payment", "debt_payment")
        b = add("cca", d + dt.timedelta(days=off), amt, "PAYMENT THANK YOU", "Payment",
                "Payment Thank You", "debt_payment", "debt_payment")
        pairs.append((a, b, "debt_payment"))

    # card B: fixed $160 minimum, Feb 2026 onward (series on checking)
    sid_b = "chk:payment to lumen card:monthly"
    b_out = []
    for i in range(3, N_MONTHS):
        y, m = ym(i)
        d = clip(y, m, 5)
        off = r.ri(0, 3)
        a = add("chk", d, -16000, "PAYMENT TO LUMEN CARD 7730", "Online payment", "Payment to Lumen Card",
                "debt_payment", "debt_payment", series=sid_b)
        b = add("ccb", d + dt.timedelta(days=off), 16000, "ONLINE PAYMENT, THANK YOU", "Payment",
                "Online Payment, Thank You", "debt_payment", "debt_payment")
        pairs.append((a, b, "debt_payment"))
        b_out.append(a)
    series_txns[sid_b] = (dict(display="Payment to Lumen Card", acct="chk", cadence="monthly",
                               kind="debt_payment", cat="debt_payment"), b_out)

    return dict(txns=txns, pairs=pairs, dup_groups=dup_groups, promo=promo, series=series_txns, seed=seed)


def finalize(seed):
    """Sort, assign ids/balances/statements. Returns a model dict used by writers + truth."""
    g = build(seed)
    txns = g["txns"]
    by_acct = {a["id"]: [] for a in ACCOUNTS}
    for t in txns:
        by_acct[t["acct"]].append(t)
    for aid, lst in by_acct.items():
        lst.sort(key=lambda t: (t["date"], t["order"]))
        n = 0
        bal = next(a for a in ACCOUNTS if a["id"] == aid)["opening"]
        for t in lst:
            bal += t["amt"]
            t["bal"] = bal
            if not t["hidden"]:
                n += 1
                t["id"] = "%s-%04d" % (aid, n)
    return g, by_acct


def balance_before(lst, opening, d):
    bal = opening
    for t in lst:
        if t["date"] < d:
            bal += t["amt"]
    return bal


def statements(by_acct):
    """Statement windows with file txns. Returns list of dicts (monthly chain + one overlap)."""
    out = []
    for a in ACCOUNTS:
        lst = by_acct[a["id"]]
        prev_close = a["opening"]
        for i in range(N_MONTHS):
            s, e = month_bounds(i)
            win = [t for t in lst if s <= t["date"] <= e]
            true_close = prev_close + sum(t["amt"] for t in win)
            vis = [t for t in win if not t["hidden"]]
            f, ext = fmt_for(a["id"], i)
            has_bal = f in ("ofx-sgml", "ofx-xml", "qfx", "csv-dialect2")
            out.append(dict(
                file="%s_%04d-%02d.%s" % (a["id"], s.year, s.month, ext), account=a["id"], format=f,
                kind="monthly", index=i, start=s, end=e, opening=prev_close, closing=true_close,
                closing_in_file=has_bal, txns=vis,
                gap=true_close - (prev_close + sum(t["amt"] for t in vis))))
            prev_close = true_close
    o = OVERLAP
    lst = by_acct[o["account"]]
    opening = balance_before(lst, next(a for a in ACCOUNTS if a["id"] == o["account"])["opening"], o["start"])
    win = [t for t in lst if o["start"] <= t["date"] <= o["end"]]
    vis = [t for t in win if not t["hidden"]]
    close = opening + sum(t["amt"] for t in win)
    out.append(dict(file="%s_%s_%s.ofx" % (o["account"], o["start"].isoformat(), o["end"].isoformat()),
                    account=o["account"], format="ofx-xml", kind="overlap", index=None,
                    start=o["start"], end=o["end"], opening=opening, closing=close,
                    closing_in_file=True, txns=vis,
                    gap=close - (opening + sum(t["amt"] for t in vis))))
    return out


def next_expected(last, cadence):
    if cadence == "weekly":
        return last + dt.timedelta(days=7)
    if cadence == "biweekly":
        return last + dt.timedelta(days=14)
    return add_months(last, {"monthly": 1, "quarterly": 3, "yearly": 12}[cadence])


def build_truth(seed):
    g, by_acct = finalize(seed)
    stmts = statements(by_acct)
    files_of = {}
    for s in stmts:
        for t in s["txns"]:
            files_of.setdefault(t["id"], []).append(s["file"])
    fmt_of = {s["file"]: s["format"] for s in stmts}
    for t in g["txns"]:
        if t["hidden"]:
            continue
        t["files"] = sorted(files_of.get(t["id"], []))
        ofx = any(fmt_of[f] in ("ofx-sgml", "ofx-xml", "qfx") for f in t["files"])
        n = int(t["id"].split("-")[1])
        t["fitid"] = ("%s%s%04d" % (t["acct"].upper(), t["date"].strftime("%Y%m%d"), n)) if ofx else None

    for t in g["txns"]:
        if t["hidden"]:
            continue
        # OFX NAME is limited to 32 chars: banks truncate, so the written payee is the cut one.
        full = merchant_key(t["payee"])
        if t["fitid"]:
            t["payee"] = t["payee"][:OFX_NAME_MAX].rstrip()
        t["key"] = merchant_key(t["payee"])
        if t["key"] != full:
            raise ValueError("OFX truncation changed merchantKey: %r -> %r" % (t["payee"], t["key"]))

    def jt(t):
        return dict(id=t["id"], accountId=t["acct"], date=t["date"].isoformat(), amountCents=t["amt"],
                    rawPayee=t["payee"], memo=t["memo"], kind=t["kind"], merchantKey=t["key"],
                    merchant=t["display"], categoryId=t["cat"], defaultCategoryId=t["dcat"],
                    fitid=t["fitid"], files=t["files"], seriesId=t["series"])

    visible = []
    for a in ACCOUNTS:
        visible += [t for t in by_acct[a["id"]] if not t["hidden"]]
    truth_txns = [jt(t) for t in visible]

    # statements
    st_json = []
    for s in stmts:
        bad = s["gap"] != 0
        st_json.append(dict(
            file=s["file"], accountId=s["account"], format=s["format"], kind=s["kind"],
            periodStart=s["start"].isoformat(), periodEnd=s["end"].isoformat(),
            openingCents=s["opening"], closingCents=s["closing"], closingInFile=s["closing_in_file"],
            txnCount=len(s["txns"]), chainIndex=s["index"], reconciles=not bad, gapCents=s["gap"]))

    recurring = []
    for sid, (sp, ts) in g["series"].items():
        ts = sorted(ts, key=lambda t: (t["date"], t["order"]))
        amts = [t["amt"] for t in ts]
        recurring.append(dict(
            id=sid, merchantKey=ts[0]["key"], merchant=sp["display"], accountId=sp["acct"],
            cadence=sp["cadence"], kind=sp["kind"], categoryId=sp["cat"],
            charges=[dict(txnId=t["id"], date=t["date"].isoformat(), amountCents=t["amt"]) for t in ts],
            typicalAmountCents=statistics.median_low(amts),
            nextExpectedDate=next_expected(ts[-1]["date"], sp["cadence"]).isoformat()))
    recurring.sort(key=lambda x: x["id"])

    pairs = []
    for k, (a, b, kind) in enumerate(g["pairs"]):
        pairs.append(dict(id="pair-%03d" % (k + 1), kind=kind, fromTxnId=a["id"], toTxnId=b["id"],
                          dayOffset=(b["date"] - a["date"]).days))

    dups = []
    for pair in g["dup_groups"]:
        t = pair[0]
        dups.append(dict(accountId=t["acct"], date=t["date"].isoformat(), amountCents=t["amt"],
                         rawPayee=t["payee"], txnIds=[p["id"] for p in pair]))

    p = g["promo"]
    promos = [dict(accountId="ccb", type="deferred_interest", merchantKey=p["key"], merchant=p["display"],
                   purchaseTxnId=p["id"], principalCents=120000, purchaseDate=p["date"].isoformat(),
                   promoEndDate="2027-01-10", termMonths=12, aprBps=2999,
                   minMonthlyPaymentCents=3600, payoffMonthlyCents=10000,
                   note="Interest accrues from purchase date at aprBps and is charged retroactively "
                        "if principal is not fully paid by promoEndDate.")]

    accounts = []
    for a in ACCOUNTS:
        vis = [t for t in by_acct[a["id"]] if not t["hidden"]]
        allt = by_acct[a["id"]]
        accounts.append(dict(
            id=a["id"], name=a["name"], type=a["type"], maskedId=a["masked"], bankId=a["bankId"],
            openingCents=a["opening"], closingCents=a["opening"] + sum(t["amt"] for t in allt),
            creditLimitCents=a["limit"], uniqueTxnCount=len(vis)))

    return dict(
        schemaVersion=1, seed=seed, anchorDate=ANCHOR.isoformat(), currency="USD",
        categories=CATEGORIES, accounts=accounts, txns=truth_txns, transferPairs=pairs,
        recurring=recurring, decoys=DECOYS, duplicates=dups, statements=st_json, promos=promos,
        unreportedLedgerItems=[dict(accountId="chk", date=HIDDEN_FEE["date"].isoformat(),
                                    amountCents=HIDDEN_FEE["amount"], rawPayee=HIDDEN_FEE["payee"],
                                    reason="posted by the bank but omitted from the statement file; "
                                           "causes the one non-reconciling statement")],
    ), stmts


def crc_ref(txn_id):
    return "%08X" % (zlib.crc32(txn_id.encode()) & 0xFFFFFFFF)
