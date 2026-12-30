#!/usr/bin/env python3
"""The launcher's text, for translating.

  python3 tools/launcher-i18n.py              how much of each language is done
  python3 tools/launcher-i18n.py --strings    every English text, as JSON (plural ones marked)
  python3 tools/launcher-i18n.py --missing de the texts German doesn't have yet, as JSON
  python3 tools/launcher-i18n.py --check      checks every language file: valid JSON, no text missing or twice,
                                              the same {placeholders}, the right number of plural forms,
                                              and texts the launcher no longer uses

The English comes from t('…'), tf('…'), tn(n, '…', '…') and N_('…') in ui/*.js, elements marked
data-t in ui/*.html, the looks in ui/looks.json and the fixed messages the core shows (whole sentences
in src-tauri/src). A translation goes in ui/i18n/<code>.json as {"English": "text"}.
Texts with {n} in them take one form per count in Polish, Russian and Ukrainian
("one|few|many") and Arabic ("two|few|many|other"); other languages give a single form. Polish,
Russian and Ukrainian give a single form only for the texts in tools/i18n-single-form.json: labels
whose words don't change with the count ("Disc {n}", "Covers ({n})").
"""
import html.parser
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UI = os.path.join(ROOT, 'ui')
CODES = ['en-GB', 'es', 'es-419', 'fr', 'fr-CA', 'pt', 'pt-BR', 'it', 'de', 'nl', 'pl', 'tr', 'el', 'bg', 'ru', 'uk',
         'vi', 'id', 'th', 'ar', 'ja', 'zh-Hans', 'zh-Hant', 'ko']
BASE = {'en-GB': 'en', 'es-419': 'es', 'fr-CA': 'fr', 'pt-BR': 'pt'}
FORMS = {'pl': 3, 'ru': 3, 'uk': 3, 'ar': 4}
# Counted texts that read right with one form in any language. Reviewed: add a text only when its
# words don't agree with the count, so "{n} gier" as one form still gets caught.
SINGLE_FORM = os.path.join(ROOT, 'tools', 'i18n-single-form.json')

LIT = r"""('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")"""


def unquote(s):
    q = s[0]
    body = s[1:-1]
    return re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t'}.get(m.group(1), m.group(1)), body) if q in '\'"' else body


def from_js(text, out, plural):
    for m in re.finditer(r'(?<![\w.$])(?:t|tf|N_)\(\s*' + LIT, text):
        out.add(unquote(m.group(1)))
    for m in re.finditer(r'(?<![\w.$])tn\([^\n]*?,\s*' + LIT + r'\s*,\s*' + LIT + r'\s*\)', text):
        out.add(unquote(m.group(1)))
        out.add(unquote(m.group(2)))
    # t(on ? 'One text' : 'Another'): both are shown, though neither comes first in the call. Only in
    # the first argument: a ternary among tf()'s values picks a value, not a text.
    for m in re.finditer(r'(?<![\w.$])(?:t|tf)\([^?()\n,{]*\?\s*' + LIT + r'\s*:\s*' + LIT, text):
        out.add(unquote(m.group(1)))
        out.add(unquote(m.group(2)))


def kotlin(text, out):
    # What an Android plugin's command answers when it can't: reject("…"), or a value given to it
    # (-> "…", ?: "…"). Android's own words can follow on a second line: i18n.js translates the first
    # one alone.
    for m in re.finditer(r'(?:reject\(|-> |\?: )"([A-Z][^"{}\\$]{6,}[.?!…])(?:\\n[^"]*)?"', text):
        out.add(m.group(1))


class Marked(html.parser.HTMLParser):
    VOID = {'br', 'img', 'input', 'meta', 'link', 'hr', 'source'}

    def __init__(self, out):
        super().__init__()
        self.out = out
        self.stack = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        marked = 'data-t' in a
        if marked:
            for k in ('title', 'aria-label', 'placeholder'):
                if a.get(k):
                    self.out.add(a[k])
        if tag not in self.VOID:
            self.stack.append(marked)

    def handle_endtag(self, tag):
        if tag not in self.VOID and self.stack:
            self.stack.pop()

    def handle_data(self, data):
        if self.stack and self.stack[-1] and data.strip():
            self.out.add(data.strip())


# Files whose texts stay English, but for the errors they give back: the Developer tab's checks, and
# what's said once the page itself crashed, with nothing left to translate it.
ENGLISH_FILES = {'devtools.rs', 'webview_crash.rs'}
# A text that isn't shown by itself: for the launcher's trail, a system notification or a file, the
# reason inside another message (io::Error), or one only developers read (String::from).
NOT_SHOWN = re.compile(r'\b(?:trail::note|notify|fs::write|io::Error::other|io::Error::new|String::from)\(')
RUST_TESTS = re.compile(r'^#\[cfg\((?:all\()?test\b[^\n]*\n[^\n;]*\{\n.*?^\}', re.M | re.S)
# A string, or something else that can have a quote in it: a comment, a raw string, a character.
RUST_STRING = re.compile(r'''//[^\n]*|r(#*)".*?"\1|'(?:[^'\\]|\\[^\n]*?)'|("(?:[^"\\]|\\.)*")''', re.S)


def rust(text, out, english=False):
    """The whole sentences in the core's code, however it gives them back."""
    text = RUST_TESTS.sub('', text)
    for m in RUST_STRING.finditer(text):
        if not m.group(2):
            continue
        before = text[:m.start()]
        line = before[before.rfind('\n') + 1:]
        # What format! fills in is another text by the time it's shown.
        filled = before.rstrip().endswith('!(')
        if filled or NOT_SHOWN.search(line) or english and not line.endswith('Error::Msg('):
            continue
        said = unquote(m.group(2))
        if re.fullmatch(r'[A-Z{][^\n]{6,}[.?!…]', said):
            out.add(said)
    # Troubleshoot's titles have no full stop.
    for m in re.finditer(r'\bcheck\("\w+", ("(?:[^"\\]|\\.)*")', text):
        out.add(unquote(m.group(1)))


def strings():
    out, plural = set(), set()
    for f in sorted(os.listdir(UI)):
        p = os.path.join(UI, f)
        if f == 'i18n.js':
            out |= set(filled_in())
        if f.startswith('_') or f == 'i18n.js':
            continue
        if f.endswith('.js'):
            from_js(open(p, encoding='utf-8').read(), out, plural)
        elif f.endswith('.html'):
            Marked(out).feed(open(p, encoding='utf-8').read())
    looks = json.load(open(os.path.join(UI, 'looks.json'), encoding='utf-8'))
    for k in looks.get('looks', []):
        for field in ('name', 'blurb', 'amount_label', 'about'):
            if isinstance(k.get(field), str) and k[field]:
                out.add(k[field])
    for folder, _, files in os.walk(os.path.join(ROOT, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'java')):
        for f in files:
            if f.endswith('.kt'):
                kotlin(open(os.path.join(folder, f), encoding='utf-8').read(), out)
    src = os.path.join(ROOT, 'src-tauri', 'src')
    for f in sorted(os.listdir(src)):
        if f.endswith('.rs') and not f.endswith('_tests.rs'):
            rust(open(os.path.join(src, f), encoding='utf-8').read(), out, f in ENGLISH_FILES)
    out.discard('')
    # Any text with a count in it can take plural forms: tf() and tn() pick the form by {n}.
    plural |= {x for x in out if '{n}' in x}
    return sorted(out), plural


def load(code, twice=None):
    p = os.path.join(UI, 'i18n', code + '.json')
    if not os.path.exists(p):
        return {}

    def pairs(kv):
        # The last copy of a repeated text wins, as with plain json.load; twice collects the repeats.
        if twice is not None:
            seen = set()
            for k, _ in kv:
                if k in seen:
                    twice.append(k)
                seen.add(k)
        return dict(kv)
    return json.load(open(p, encoding='utf-8'), object_pairs_hook=pairs)


def holes(s):
    return sorted(set(re.findall(r'\{(\w+)\}', s)))


def coded(en):
    """The code in front of a coded core message (PICK_EXE|…, NEED_COPY|…), or None.

    The UI matches these codes (app.js: /^PICK_EXE\\|/), so a translation must keep the code and
    every bar. A text like 'Light|theme' only has context after the bar and translates as one form.
    """
    prefix = en.split('|')[0]
    if '|' in en and re.fullmatch(r'[A-Z][A-Z_]*', prefix):
        return prefix
    return None


def missing(code, d, eng):
    """The texts a language shows in English because its file doesn't have them.

    en-GB only lists the words spelled differently and reads the rest as English; fr-CA, es-419
    and pt-BR read what they don't have from fr, es and pt. A language without a file isn't
    checked. An empty translation counts as missing: i18n.js shows the English for it.
    """
    base = BASE.get(code)
    if base == 'en' or not os.path.exists(os.path.join(UI, 'i18n', code + '.json')):
        return []
    if base:
        d = {**load(base), **d}
    return [en for en in eng if not d.get(en)]


def filled_in():
    """The core's messages with something filled in that i18n.js knows (FILLED_IN)."""
    js = open(os.path.join(UI, 'i18n.js'), encoding='utf-8').read()
    return [unquote(m) for m in re.findall(LIT, re.search(r'const FILLED_IN = \[(.*?)\n  \];', js, re.S).group(1))]


def not_said():
    """The ones of them the core doesn't say in those words, whatever it calls what it fills in."""
    if not os.path.exists(os.path.join(UI, 'i18n.js')):
        return []
    src = os.path.join(ROOT, 'src-tauri', 'src')
    core = ''.join(open(os.path.join(src, f), encoding='utf-8').read() for f in os.listdir(src) if f.endswith('.rs'))
    texts = re.findall(r'(?:format!|Error::other)\(\s*"((?:[^"\\]|\\.)*)"', core)
    # A code in front (CONVERT|…) isn't shown, and two values side by side are one in the list.
    said = {re.sub(r'(?:\{[^{}]*\})+', '{}', re.sub(r'^[A-Z_]+\|', '', text)) for text in texts}
    return [en for en in filled_in() if re.sub(r'\{\w+\}', '{}', en) not in said]


def check():
    eng, plural = strings()
    have = set(eng)
    single = set(json.load(open(SINGLE_FORM, encoding='utf-8')))
    bad = 0
    for en in not_said():
        print(f'i18n.js: the core has no message like this: {en!r}')
        bad += 1
    for code in CODES:
        try:
            twice = []
            d = load(code, twice)
        except ValueError as e:
            print(f'{code}: not valid JSON: {e}')
            bad += 1
            continue
        for en in twice:
            print(f'{code}: in the file twice: {en!r}')
            bad += 1
        base = BASE.get(code, code)
        for en in missing(code, d, eng):
            print(f'{code}: missing: {en!r}')
            bad += 1
        for en, tr in d.items():
            if not isinstance(tr, str):
                print(f'{code}: not text: {en!r}')
                bad += 1
                continue
            # A text the launcher doesn't show anymore can't show wrong: it's only listed.
            if en not in have:
                print(f'{code}: no longer used: {en!r}')
                continue
            parts = tr.split('|')
            want = FORMS.get(base, 1) if en in plural else 1
            code_prefix = coded(en)
            if code_prefix:
                want = len(en.split('|'))
            if code_prefix and parts[0] != code_prefix:
                print(f'{code}: starts {parts[0]!r}, wants {code_prefix!r}: {en!r} -> {tr!r}')
                bad += 1
            # One form is fine when the sentence doesn't agree with the count ("Disc {n}",
            # "Updates ready: {n}"): pickForm leaves a text without bars as it is. Only the reviewed
            # texts in SINGLE_FORM get that (Arabic, as before, for any text).
            one_ok = en in plural and len(parts) == 1 and (base == 'ar' or en in single)
            if len(parts) != want and not one_ok:
                print(f'{code}: {len(parts)} forms, wants {want}: {en!r} -> {tr!r}')
                bad += 1
            for p in parts:
                # A form can say the count in its words and leave {n} out (Arabic's dual).
                if holes(p) != holes(en) and not (en in plural and holes(p) == [h for h in holes(en) if h != 'n']):
                    print(f'{code}: placeholders {holes(p)} vs {holes(en)}: {en!r} -> {tr!r}')
                    bad += 1
    return bad


def main():
    a = sys.argv[1:]
    eng, plural = strings()
    if a[:1] == ['--strings']:
        print(json.dumps([{'en': s, 'plural': True} if s in plural else {'en': s} for s in eng], ensure_ascii=False, indent=1))
    elif a[:1] == ['--missing'] and len(a) > 1:
        d = load(a[1])
        if a[1] in BASE and BASE[a[1]] != 'en':
            d = {**load(BASE[a[1]]), **d}
        print(json.dumps([{'en': s, 'plural': True} if s in plural else {'en': s} for s in eng if s not in d], ensure_ascii=False, indent=1))
    elif a[:1] == ['--check']:
        sys.exit(1 if check() else 0)
    else:
        print(f'{len(eng)} texts ({len(plural)} with plural forms)')
        for code in CODES:
            d = load(code)
            if code in BASE and BASE[code] != 'en':
                d = {**load(BASE[code]), **d}
            n = sum(1 for s in eng if s in d)
            print(f'  {code:8} {n:5} / {len(eng)}')


if __name__ == '__main__':
    main()
