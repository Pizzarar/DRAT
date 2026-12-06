import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SYNTH = os.path.dirname(HERE)
sys.path.insert(0, SYNTH)
import generate  # noqa: E402


def read(path, mode="r"):
    with open(path, mode) as f:
        return f.read()


def run(out, seed=1):
    subprocess.run([sys.executable, "-I", SYNTH, "--seed", str(seed), "--out", out], check=True,
                   capture_output=True)


def digests(d):
    return {n: hashlib.sha256(read(os.path.join(d, n), "rb")).hexdigest()
            for n in sorted(os.listdir(d))}


class SynthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.a = os.path.join(cls.tmp.name, "a")
        cls.b = os.path.join(cls.tmp.name, "b")
        run(cls.a)
        run(cls.b)
        cls.truth = json.loads(read(os.path.join(cls.a, "truth.json")))

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_deterministic(self):
        da, db = digests(self.a), digests(self.b)
        self.assertEqual(da, db)
        self.assertGreater(len(da), 40)

    def test_seed_changes_output(self):
        c = os.path.join(self.tmp.name, "c")
        run(c, seed=2)
        self.assertNotEqual(digests(self.a)["truth.json"], digests(c)["truth.json"])

    def test_no_crlf_or_non_ascii(self):
        for n in os.listdir(self.a):
            data = read(os.path.join(self.a, n), "rb")
            self.assertNotIn(b"\r", data, n)
            data.decode("ascii")

    def test_balances_reconcile_except_one(self):
        t = self.truth
        bad = [s for s in t["statements"] if not s["reconciles"]]
        self.assertEqual([(s["file"], s["gapCents"]) for s in bad], [("chk_2026-04.ofx", -1500)])
        prev = {}
        for s in t["statements"]:
            if s["kind"] != "monthly":
                continue
            sm = sum(x["amountCents"] for x in t["txns"] if s["file"] in x["files"])
            self.assertEqual(s["txnCount"], sum(1 for x in t["txns"] if s["file"] in x["files"]))
            if s["chainIndex"] > 0:
                self.assertEqual(s["openingCents"], prev[s["accountId"]])
                gap = s["closingCents"] - (prev[s["accountId"]] + sm)
                self.assertEqual(gap, s["gapCents"], s["file"])
            prev[s["accountId"]] = s["closingCents"]
        for a in t["accounts"]:
            self.assertEqual(prev[a["id"]], a["closingCents"])
            total = sum(x["amountCents"] for x in t["txns"] if x["accountId"] == a["id"])
            hidden = sum(u["amountCents"] for u in t["unreportedLedgerItems"] if u["accountId"] == a["id"])
            self.assertEqual(a["openingCents"] + total + hidden, a["closingCents"])
            self.assertEqual(a["uniqueTxnCount"], sum(1 for x in t["txns"] if x["accountId"] == a["id"]))

    def test_transfer_pairs(self):
        t = self.truth
        by = {x["id"]: x for x in t["txns"]}
        kinds = set()
        for p in t["transferPairs"]:
            a, b = by[p["fromTxnId"]], by[p["toTxnId"]]
            self.assertEqual(a["amountCents"], -b["amountCents"])
            self.assertLess(a["amountCents"], 0)
            self.assertNotEqual(a["accountId"], b["accountId"])
            self.assertIn(p["dayOffset"], (0, 1, 2, 3))
            kinds.add(p["kind"])
            self.assertEqual(a["categoryId"], "transfer" if p["kind"] == "transfer" else "debt_payment")
        self.assertEqual(kinds, {"transfer", "debt_payment"})

    def test_recurring_charges_exist(self):
        t = self.truth
        by = {x["id"]: x for x in t["txns"]}
        cad = {r["cadence"] for r in t["recurring"]}
        self.assertEqual(cad, {"weekly", "biweekly", "monthly", "quarterly", "yearly"})
        for r in t["recurring"]:
            self.assertGreaterEqual(len(r["charges"]), 2 if r["cadence"] == "yearly" else 3)
            ds = [c["date"] for c in r["charges"]]
            self.assertEqual(ds, sorted(ds))
            for c in r["charges"]:
                x = by[c["txnId"]]
                self.assertEqual((x["date"], x["amountCents"], x["accountId"]),
                                 (c["date"], c["amountCents"], r["accountId"]))
                self.assertEqual(x["merchantKey"], r["merchantKey"])
            if r["cadence"] in ("monthly", "quarterly"):
                typ = abs(r["typicalAmountCents"])
                for c in r["charges"]:
                    self.assertLessEqual(abs(abs(c["amountCents"]) - typ), typ * 0.10 + 1)
        keys = {(r["merchantKey"], r["accountId"]) for r in t["recurring"]}
        for d in t["decoys"]:
            self.assertNotIn((d["merchantKey"], d["accountId"]), keys)

    def test_duplicates_and_overlap(self):
        t = self.truth
        by = {x["id"]: x for x in t["txns"]}
        self.assertGreaterEqual(len(t["duplicates"]), 3)
        for d in t["duplicates"]:
            a, b = (by[i] for i in d["txnIds"])
            self.assertNotEqual(a["id"], b["id"])
            self.assertEqual((a["date"], a["amountCents"], a["rawPayee"]), (b["date"], b["amountCents"], b["rawPayee"]))
        multi = [x for x in t["txns"] if len(x["files"]) > 1]
        self.assertGreater(len(multi), 10)
        rows = sum(s["txnCount"] for s in t["statements"])
        self.assertEqual(rows, sum(len(x["files"]) for x in t["txns"]))
        self.assertGreater(rows, len(t["txns"]))
        # fitid unique per account
        seen = set()
        for x in t["txns"]:
            if x["fitid"]:
                self.assertNotIn((x["accountId"], x["fitid"]), seen)
                seen.add((x["accountId"], x["fitid"]))

    def test_categories_and_promo(self):
        t = self.truth
        self.assertEqual(len(t["categories"]), 17)
        for x in t["txns"]:
            self.assertIn(x["categoryId"], t["categories"])
        self.assertEqual(len(t["promos"]), 1)
        p = t["promos"][0]
        by = {x["id"]: x for x in t["txns"]}
        self.assertEqual(by[p["purchaseTxnId"]]["amountCents"], -p["principalCents"])

    def test_formats_present(self):
        fm = {s["format"] for s in self.truth["statements"]}
        self.assertEqual(fm, {"ofx-sgml", "ofx-xml", "qfx", "csv-dialect1", "csv-dialect2", "csv-dialect3"})
        sgml = read(os.path.join(self.a, "chk_2025-11.ofx"))
        self.assertIn("<TRNTYPE>", sgml)
        self.assertNotIn("</TRNAMT>", sgml)
        self.assertIn("[-5:EST]", "".join(read(os.path.join(self.a, n)) for n in os.listdir(self.a) if n.endswith(".ofx")))
        self.assertIn("<INTU.BID>", read(os.path.join(self.a, "sav_2025-11.qfx")))
        self.assertIn('"ONLINE PAYMENT, THANK YOU"', read(os.path.join(self.a, "ccb_2026-02.csv")))

    def test_merchant_key_rule(self):
        mk = generate.merchant_key
        self.assertEqual(mk("POS DEBIT 1234 SAFEWAY #1234 SEATTLE WA"), "safeway")
        self.assertEqual(mk("SQ *BLUE FERN CAFE 0042 PORTLAND OR"), "blue fern cafe")
        self.assertEqual(mk("AMZN Mktp US*2K3L41"), "amzn mktp us")
        self.assertEqual(mk("UBER *TRIP"), "uber")
        self.assertEqual(mk("NETFLIX.COM"), "netflix")
        self.assertEqual(mk("TRADER JOE'S #552 TACOMA"), "trader joes")
        self.assertEqual(mk("RIVERSIDE DENTAL GROUP"), "riverside dental group")
        for x in self.truth["txns"]:
            self.assertEqual(x["merchantKey"], mk(x["rawPayee"]), x["rawPayee"])

    def test_default_category(self):
        t = self.truth
        unknown = [x for x in t["txns"] if x["defaultCategoryId"] is None]
        self.assertTrue(unknown)
        self.assertLessEqual(len(unknown), 0.05 * len(t["txns"]))
        self.assertIn("the gilded fork", {x["merchantKey"] for x in unknown})
        for x in t["txns"]:
            self.assertIn("defaultCategoryId", x)
            if x["defaultCategoryId"] is not None:
                self.assertIn(x["defaultCategoryId"], t["categories"])
        # one merchantKey never mixes known and unknown defaults
        seen = {}
        for x in t["txns"]:
            seen.setdefault(x["merchantKey"], set()).add(x["defaultCategoryId"])
        self.assertTrue(all(len(v) == 1 for v in seen.values()))

    def test_payees_are_realistic(self):
        ofx_names = [x["rawPayee"] for x in self.truth["txns"] if x["fitid"]]
        self.assertTrue(all(len(n) <= 32 for n in ofx_names))
        raw = " ".join(x["rawPayee"] for x in self.truth["txns"])
        for needle in ("SAFEWAY #", "SHELL OIL", "NETFLIX.COM", "AMZN Mktp US*", "CVS/PHARMACY #", "POS DEBIT",
                       "SQ *", "UBER *TRIP"):
            self.assertIn(needle, raw)
        for gone in ("ORCHARD", "STREAMFLIX", "GAMEVAULT", "PINECREST", "GREENLEAF", "NORTHWIND"):
            self.assertNotIn(gone, raw)

    def test_promo_semantics(self):
        p = self.truth["promos"][0]
        self.assertLess(p["minMonthlyPaymentCents"], p["payoffMonthlyCents"])
        self.assertEqual(p["payoffMonthlyCents"] * p["termMonths"], p["principalCents"])


if __name__ == "__main__":
    unittest.main()
