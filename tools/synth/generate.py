"""Ledger + truth generation. Pure, seeded, stdlib only. Never reads the clock."""
import calendar
import datetime as dt
import statistics
import zlib

D = dt.date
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
BAD = dict(account="chk", month=5)           # Apr 2026; one unreported $15.00 fee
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
# Discretionary merchants: key = display.lower()
# forms: 'chk' (bank-account style) / 'cc' (card style); {s}=store number, {pin}=4 digits
# --------------------------------------------------------------------------
def M(display, cat, accts, forms, stores, lo, hi, rate):
    return dict(display=display, key=display.lower(), cat=cat, accts=accts, forms=forms,
                stores=stores, lo=lo, hi=hi, rate=rate)


POOL = [
    M("Greenleaf Market", "groceries", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} GREENLEAF MARKET #{s} SEATTLE WA",
       "cc": "GREENLEAF MARKET #{s} SEATTLE WA"}, ["4471", "4472"], 2200, 14500, 3.0),
    M("Harvest Hall Foods", "groceries", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} HARVEST HALL FOODS #{s} TACOMA WA",
       "cc": "HARVEST HALL FOODS #{s} TACOMA WA"}, ["0310"], 1800, 9800, 1.5),
    M("Blue Fern Cafe", "dining", ["chk", "cca"],
      {"chk": "SQ *BLUE FERN CAFE {s} PORTLAND OR", "cc": "SQ *BLUE FERN CAFE {s} PORTLAND OR"},
      ["0042"], 450, 2100, 2.5),
    M("Harbor Taco", "dining", ["cca"], {"cc": "TST* HARBOR TACO {s}"}, ["1187"], 900, 2600, 1.5),
    M("The Gilded Fork", "dining", ["cca"],
      {"cc": 'THE "GILDED" FORK {s} PORTLAND OR'}, ["0098"], 3800, 9500, 0.6),
    M("Sundial Pizza", "dining", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} SUNDIAL PIZZA #{s} TACOMA WA", "cc": "SUNDIAL PIZZA #{s} TACOMA WA"},
      ["0220"], 1500, 4200, 1.0),
    M("Trailhead Fuel", "fuel", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} TRAILHEAD FUEL #{s} TACOMA WA", "cc": "TRAILHEAD FUEL #{s} TACOMA WA"},
      ["2210", "2214"], 2800, 6800, 3.0),
    M("Citylink Transit", "transport", ["chk", "cca"],
      {"chk": "CITYLINK TRANSIT {s}", "cc": "CITYLINK TRANSIT {s}"}, ["0044"], 275, 3000, 1.2),
    M("Wellspring Pharmacy", "health", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} WELLSPRING PHARMACY #{s} SEATTLE WA",
       "cc": "WELLSPRING PHARMACY #{s} SEATTLE WA"}, ["0312"], 600, 4800, 1.0),
    M("Moonlit Cinemas", "entertainment", ["cca"],
      {"cc": "MOONLIT CINEMAS #{s} PORTLAND OR"}, ["0008"], 1200, 3600, 0.8),
    M("Gamevault", "entertainment", ["cca"], {"cc": "PAYPAL *GAMEVAULT"}, ["0"], 499, 5999, 0.4),
    M("Orchardmart", "shopping", ["chk", "cca"],
      {"chk": "POS DEBIT {pin} ORCHARDMART #{s} SEATTLE WA", "cc": "ORCHARDMART #{s} SEATTLE WA"},
      ["1190"], 1500, 18000, 1.2),
    M("Threadbare Apparel", "shopping", ["cca", "ccb"],
      {"cc": "THREADBARE APPAREL #{s} PORTLAND OR"}, ["0507"], 2500, 12000, 0.6),
    M("Homestead Hardware", "shopping", ["cca", "ccb"],
      {"cc": "HOMESTEAD HARDWARE #{s} TACOMA WA"}, ["0631"], 800, 9000, 0.7),
    M("Pageturner Books", "shopping", ["cca"],
      {"cc": "PAGETURNER BOOKS #{s} SEATTLE WA"}, ["0019"], 900, 4500, 0.5),
    M("Staywell Inn", "travel", ["cca"],
      {"cc": "STAYWELL INN #{s} BOISE ID"}, ["0884"], 11000, 24000, 0.15),
    M("Northwind Air", "travel", ["cca"],
      {"cc": "NORTHWIND AIR, INC 0162345678901"}, ["0"], 18000, 52000, 0.15),
    M("Evergreen Dental", "health", ["chk"],
      {"chk": "EVERGREEN DENTAL GROUP"}, ["0"], 4000, 25000, 0.0),   # fixed hits, see decoys
    M("Atm Fee Non-Network", "fees", ["chk"],
      {"chk": "ATM FEE NON-NETWORK"}, ["0"], 350, 350, 0.3),
]
POOL_BY_KEY = {m["key"]: m for m in POOL}

# Recurring series: (display, payee, memo, acct, cadence, kind, cat, base cents (positive), drift, extra)
SERIES = [
    dict(display="Maplewood Properties Rent", payee="MAPLEWOOD PROPERTIES RENT", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="rent", base=145000, drift=0.0, day=1, jitter=0),
    dict(display="Brightgrid Electric", payee="BRIGHTGRID ELECTRIC AUTOPAY", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="utilities", base=9400, drift=0.08, day=12, jitter=0),
    dict(display="Nimbusnet Internet", payee="NIMBUSNET INTERNET", memo="ACH debit",
         acct="chk", cadence="monthly", kind="bill", cat="phone_internet", base=6999, drift=0.0, day=18, jitter=0),
    dict(display="Halcyon Logistics Payroll", payee="HALCYON LOGISTICS PAYROLL", memo="Direct deposit",
         acct="chk", cadence="biweekly", kind="income", cat="income", base=185000, drift=0.0,
         start=D(2025, 11, 7)),
    dict(display="Coastline Water & Sewer", payee="COASTLINE WATER & SEWER", memo="ACH debit",
         acct="chk", cadence="quarterly", kind="bill", cat="utilities", base=8800, drift=0.05, day=20,
         months=(1, 4, 7, 10)),
    dict(display="Safeharbor Auto Insurance", payee="SAFEHARBOR AUTO INSURANCE ANNUAL", memo="ACH debit",
         acct="chk", cadence="yearly", kind="bill", cat="insurance", base=58400, drift=0.0,
         dates=(D(2025, 11, 14), D(2026, 11, 14))),
    dict(display="Streamflix", payee="PAYPAL *STREAMFLIX", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="entertainment", base=1599, drift=0.0,
         day=8, jitter=1),
    dict(display="Tellowave Wireless", payee="TELLOWAVE WIRELESS", memo="Card purchase",
         acct="cca", cadence="monthly", kind="bill", cat="phone_internet", base=4500, drift=0.0,
         day=21, jitter=0),
    dict(display="Dailyledger News", payee="SQ *DAILYLEDGER NEWS", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="subscriptions", base=1000, drift=0.0,
         day=22, jitter=0),
    dict(display="Cloudnest Storage", payee="CLOUDNEST STORAGE", memo="Card purchase",
         acct="cca", cadence="monthly", kind="subscription", cat="subscriptions", base=299, drift=0.0,
         day=3, jitter=0),
    dict(display="Pinecrest Csa Box", payee="PINECREST CSA BOX #{s}", memo="Card purchase",
         acct="cca", cadence="weekly", kind="subscription", cat="groceries", base=3200, drift=0.05,
         start=D(2025, 11, 1), store="0077"),
    dict(display="Tunebox Music", payee="TUNEBOX MUSIC", memo="Card purchase",
         acct="ccb", cadence="monthly", kind="subscription", cat="entertainment", base=1099, drift=0.0,
         day=14, jitter=0),
    dict(display="Ironleaf Fitness", payee="IRONLEAF FITNESS #0188", memo="Card purchase",
         acct="ccb", cadence="monthly", kind="subscription", cat="health", base=3500, drift=0.0,
         day=9, jitter=0),
]

DECOYS = [
    dict(merchantKey="archway tax prep", accountId="chk", reason="only two hits (monthly cadence needs >=3)"),
    dict(merchantKey="interest paid", accountId="sav", reason="monthly cadence but amounts vary far beyond +-10%"),
    dict(merchantKey="evergreen dental", accountId="chk", reason="two hits ~6 months apart (unsupported semiannual cadence)"),
    dict(merchantKey="blue fern cafe", accountId="cca", reason="frequent but irregular dates and amounts"),
    dict(merchantKey="trailhead fuel", accountId="chk", reason="frequent but irregular dates and amounts"),
    dict(merchantKey="payment to juniper visa", accountId="chk", reason="monthly debt payment but amount = prior statement balance (varies >10%)"),
]


def cents(x):
    return int(round(x))


def build(seed):
    r = RNG(seed)
    txns = []

    def add(acct, date, amt, payee, memo, display, cat, kind, series=None, hidden=False):
        t = dict(acct=acct, date=date, amt=amt, payee=payee, memo=memo, display=display,
                 key=display.lower(), cat=cat, kind=kind, series=series, hidden=hidden,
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
            payee = sp["payee"].replace("{s}", sp.get("store", ""))
            t = add(sp["acct"], d, amt, payee, sp["memo"], sp["display"], sp["cat"], sp["kind"], series=sid)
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
                    form = m["forms"].get("chk" if acct == "chk" else "cc")
                    payee = form.replace("{s}", r.pick(m["stores"])).replace("{pin}", "%04d" % r.ri(1000, 9999))
                    memo = "POS purchase" if acct == "chk" else "Card purchase"
                    kind = "fee" if m["cat"] == "fees" else "purchase"
                    add(acct, D(s.year, s.month, day), amt, payee, memo, m["display"], m["cat"], kind)

    # fixed-date one-offs: decoys, refund, big promo purchase
    dental = POOL_BY_KEY["evergreen dental"]
    add("chk", D(2026, 1, 20), -8000, "EVERGREEN DENTAL GROUP", "POS purchase", dental["display"], "health", "purchase")
    add("chk", D(2026, 7, 20), -8000, "EVERGREEN DENTAL GROUP", "POS purchase", dental["display"], "health", "purchase")
    add("chk", D(2026, 2, 3), -12000, "ARCHWAY TAX PREP", "POS purchase", "Archway Tax Prep", "fees", "purchase")
    add("chk", D(2026, 3, 3), -8500, "ARCHWAY TAX PREP", "POS purchase", "Archway Tax Prep", "fees", "purchase")
    add("cca", D(2026, 5, 17), 4599, "ORCHARDMART #1190 SEATTLE WA", "Card refund", "Orchardmart", "shopping", "refund")
    promo = add("ccb", D(2026, 1, 10), -120000, "BRIGHTHOME FURNITURE, SEATTLE WA", "Card purchase",
                "Brighthome Furniture", "shopping", "purchase")
    add("chk", HIDDEN_FEE["date"], HIDDEN_FEE["amount"], HIDDEN_FEE["payee"], "Fee", "Wire Fee", "fees", "fee",
        hidden=True)

    # same-day identical duplicate charges (both are real)
    dup_groups = []
    for acct, d, amt, payee, disp, cat, memo in [
        ("chk", D(2026, 2, 24), -1450, "SQ *BLUE FERN CAFE 0042 PORTLAND OR", "Blue Fern Cafe", "dining", "POS purchase"),
        ("cca", D(2026, 6, 13), -1275, "TST* HARBOR TACO 1187", "Harbor Taco", "dining", "Card purchase"),
        ("chk", D(2026, 9, 10), -4200, "POS DEBIT 5521 TRAILHEAD FUEL #2210 TACOMA WA", "Trailhead Fuel", "fuel", "POS purchase"),
        ("ccb", D(2026, 8, 22), -3380, "GREENLEAF MARKET #4471 SEATTLE WA", "Greenleaf Market", "groceries", "Card purchase"),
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
    opening = balance_before(lst, 400000, o["start"])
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

    def jt(t):
        return dict(id=t["id"], accountId=t["acct"], date=t["date"].isoformat(), amountCents=t["amt"],
                    rawPayee=t["payee"], memo=t["memo"], kind=t["kind"], merchantKey=t["key"],
                    merchant=t["display"], categoryId=t["cat"], fitid=t["fitid"], files=t["files"],
                    seriesId=t["series"])

    visible = []
    for a in ACCOUNTS:
        visible += [t for t in by_acct[a["id"]] if not t["hidden"]]
    truth_txns = [jt(t) for t in visible]

    # statements
    first_idx = {}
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
            id=sid, merchantKey=sp["display"].lower(), merchant=sp["display"], accountId=sp["acct"],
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
                   minMonthlyPaymentCents=16000, payoffMonthlyCents=10000,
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
