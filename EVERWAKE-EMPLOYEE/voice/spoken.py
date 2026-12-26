"""Spells a sentence the way a Cairene says it, for the voice only. The customer never sees this.

The voice trips on ق, which people in Cairo say as a light stop (دقيقة is "di'ee'a"),
and on ذ and ث, which they say as ز and ت. Words said with a real ق are left alone.
"""
import re

REAL_QAF = ("قاهر", "قرآن", "قرية", "قانون", "ثقاف", "موسيق", "اقتصاد", "استقلال")
EXACT = {"ذكاء": "زكاء", "اصطناعي": "إصطناعي", "دقيقة": "دئيئة", "دلوقتي": "دلوأتي", "oversized": "أوفر سايزد", "fit": "فيت", "size": "سايز"}
SOUNDS = (("ذ", "ز"), ("ث", "س"))
DROP = re.compile("[\u064B-\u0652\u0640]")


def word(w):
    bare = DROP.sub("", w)
    if bare in EXACT:
        return EXACT[bare]
    if "ق" in bare and not any(r in bare for r in REAL_QAF):
        w = re.sub(r"^(ال|لل|)ق", r"\1أ", bare).replace("ق", "ئ")      # قميص -> أميص, مقاس -> مئاس
    for a, b in SOUNDS:
        w = w.replace(a, b)
    return w


def spoken(text):
    return re.sub(r"[\u0621-\u0652a-zA-Z]+", lambda m: word(m.group(0)), text)
