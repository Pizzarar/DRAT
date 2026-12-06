"""Synthetic statement generator. Usage: python -I tools/synth --seed 1 --out fixtures/statements"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # no-op safety if run as a module

import generate  # noqa: E402
import formats  # noqa: E402


def write(path, text):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="synth", description=__doc__)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    truth, stmts = generate.build_truth(a.seed)
    os.makedirs(a.out, exist_ok=True)
    for st in stmts:
        write(os.path.join(a.out, st["file"]), formats.render(st))
    write(os.path.join(a.out, "truth.json"),
          json.dumps(truth, sort_keys=True, indent=2, ensure_ascii=True) + "\n")
    print("wrote %d statements + truth.json to %s" % (len(stmts), a.out))


if __name__ == "__main__":
    main()
