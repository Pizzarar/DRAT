import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SYNTH = os.path.dirname(HERE)


def run(out, seed=1):
    subprocess.run([sys.executable, "-I", SYNTH, "--seed", str(seed), "--out", out], check=True,
                   capture_output=True)


def digests(d):
    return {n: hashlib.sha256(open(os.path.join(d, n), "rb").read()).hexdigest()
            for n in sorted(os.listdir(d))}


class SynthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.a = os.path.join(cls.tmp.name, "a")
        cls.b = os.path.join(cls.tmp.name, "b")
        run(cls.a)
        run(cls.b)
        cls.truth = json.load(open(os.path.join(cls.a, "truth.json")))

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
            data = open(os.path.join(self.a, n), "rb").read()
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
        sgml = open(os.path.join(self.a, "chk_2025-11.ofx")).read()
        self.assertIn("<TRNTYPE>", sgml)
        self.assertNotIn("</TRNAMT>", sgml)
        self.assertIn("[-5:EST]", "".join(open(os.path.join(self.a, n)).read() for n in os.listdir(self.a) if n.endswith(".ofx")))
        self.assertIn("<INTU.BID>", open(os.path.join(self.a, "sav_2025-11.qfx")).read())
        self.assertIn('"ONLINE PAYMENT, THANK YOU"', open(os.path.join(self.a, "ccb_2026-02.csv")).read())


if __name__ == "__main__":
    unittest.main()
