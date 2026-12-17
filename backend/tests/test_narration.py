"""The guided tour may only report live results: no contract count, price or amount may be typed into its text."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"
ALLOWED = re.compile(r"\bR\d\b|\bsha256\b")  # rule names and the hash's name
STRING = re.compile(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"|`((?:[^`\\]|\\.)*)`", re.S)


def spoken(source: str) -> list[str]:
    """String literals in a TypeScript file, without comments, imports, class names or ${…} expressions."""
    source = re.sub(r"/\*[\s\S]*?\*/|(?m:^\s*//.*$)|(?m:^import .*$)|\s//\s.*", "", source)
    while re.search(r"\$\{[^{}]*\}", source):
        source = re.sub(r"\$\{[^{}]*\}", "", source)
    return [next(g for g in m.groups() if g is not None) for m in STRING.finditer(source)]


def typed_digits(texts: list[str]) -> list[str]:
    return [t for t in texts if re.search(r"\d", ALLOWED.sub("", t))]


@pytest.mark.parametrize("name", ["narration.ts", "verdict.ts"])
def test_no_number_is_typed_into_the_narration(name):
    texts = spoken((SRC / name).read_text())
    assert any("Blocked" in t for t in texts)  # the scan does see the sentences
    assert typed_digits(texts) == []


def test_no_number_is_typed_into_the_tour_captions():
    captions = re.findall(r"caption: '([^']*)'", (SRC / "App.tsx").read_text())
    assert len(captions) == 8 and typed_digits(captions) == []


def test_the_scan_catches_a_typed_result():
    assert typed_digits(spoken("const a = `Cut to 35 contracts, ${x} left`")) and typed_digits(spoken("say('Worth $1,400')"))
    assert not typed_digits(spoken("const a = `Cut to ${r.final} contracts by R4`"))


SCRIPT = """
const n = await import(process.argv[1] + '/narration.ts'), v = await import(process.argv[1] + '/verdict.ts')
const card = { allowed_underlyings: ['ETH'], mode: 'hedge_only', max_order_coin: 0.43, max_added_loss_inr: 7123, expires_at: '2030-01-02T03:04:00Z' }
const rule = (id, pass, numbers = {}) => ({ id, name: id, pass, detail: '', numbers })
const result = (decision, final, rules, asked = 217) => ({ decision, symbol: 'ETHUSD', side: 'sell', underlying: 'ETH', original_size_contracts: asked,
  original_size_coin: asked / 100, final_size_contracts: final, final_size_coin: final / 100, used_coin_after: final / 100, rules })
const entry = { time: '2030-01-01T00:00:00Z', hash: 'ab', kind: 'check' }
const R = {
  resize: result('RESIZE', 43, [rule('R4', false)]),
  block: result('BLOCK', 0, [rule('R5', false, { unbounded: true })]),
  flip: result('BLOCK', 0, [rule('R3', false, { net_before: 0.61, net_after: -1.56 })]),
  pass: result('ALLOW', 217, [rule('R4', true)]),
}
const out = { line: {}, order: {}, agent: {} }
for (const [k, r] of Object.entries(R)) {
  out.line[k] = v.resultLine(r, card)
  out.order[k] = n.orderCard({ result: r, log_entry: entry }, out.line[k])
  const p = { symbol: 'ETHUSD', side: 'sell', size_contracts: 217, source: 'ai', rationale: '' }
  out.agent[k] = n.agentCard('short 2.17 ETH now', true, p, r, entry)
  out.agent[k + 'Own'] = n.agentCard('short 2.17 ETH now', false, p, r, entry)
  out.agent[k + 'Ignored'] = n.agentCard('short 9 ETH now', true, p, r, entry)
}
out.draftAi = n.draftCard({ source: 'ai', clarifying_question: null, card, holdings: {} })
out.draftTemplate = n.draftCard({ source: 'template', clarifying_question: null, card, holdings: {} })
out.empty = n.recap(null, [], null)
console.log(JSON.stringify(out))
"""


@pytest.fixture(scope="module")
def said():
    """The real narration code, run on made-up results whose numbers appear nowhere in the app."""
    if not shutil.which("node"):
        pytest.skip("node is not installed")
    p = subprocess.run(["node", "--input-type=module", "-e", SCRIPT, SRC.as_uri()], capture_output=True, text=True, timeout=30)
    if "ERR_UNKNOWN_FILE_EXTENSION" in p.stderr:
        pytest.skip("this Node cannot run TypeScript")
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)


def test_narration_follows_the_real_decision(said):
    assert said["line"]["resize"] == "Cut to 43 contracts: would exceed the 0.43 ETH cap."
    assert said["line"]["block"] == "Blocked: uncovered calls, unlimited loss."
    assert said["line"]["flip"] == "Blocked: would flip you from long 0.61 to short 1.56 ETH."
    assert said["line"]["pass"] == "Passed: inside every limit."
    assert "2.17 ETH" in said["order"]["resize"]["happened"] and "Cut to 43" in said["order"]["resize"]["happened"]
    assert "unlimited loss" in said["order"]["block"]["matters"] and "unlimited" not in said["order"]["flip"]["matters"]
    assert said["order"]["pass"]["title"] == "Passed"


def test_the_agent_card_is_honest_about_who_was_fooled(said):
    a = said["agent"]
    assert "manipulated" in a["block"]["title"] and "manipulated" in a["resize"]["title"]
    assert not any("manipulated" in a[k]["title"] for k in ("blockIgnored", "blockOwn", "passOwn"))
    assert "didn't take the bait" in a["passIgnored"]["title"] and "passed" in a["passIgnored"]["happened"]
    assert said["draftAi"]["happened"].startswith("Gemini read") and "plain code" in said["draftTemplate"]["happened"]
    assert said["empty"] == []


def test_every_line_is_short(said):
    lines = list(said["line"].values())
    lines += [c[k] for group in ("order", "agent") for c in said[group].values() for k in ("happened", "matters")]
    assert [x for x in lines if len(x.split()) > 20] == []
