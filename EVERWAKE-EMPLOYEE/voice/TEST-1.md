# Voice test 1: is the free Egyptian voice ready?

**Not for customers.** It says some words wrong, prices included.

26 December 2026. NAMAA-Egyptian-TTS, nothing trained. Six lines (`lines.json`),
three recordings of each, made three ways. An Egyptian speech recogniser
(QwenCleo-ASR) wrote down what it heard and `listen.py` counted the letters that differ.

| How the words were given to the voice | Letters that differ, average of 18 | The three recordings of the ق line |
|---|---|---|
| As written | 19% | 33, 31, 24% |
| Spelled the Cairo way (`spoken.py`) | 17% | 22, 45, 31% |
| As written, with less variety (`--steady 0.5`) | 16% | 9, 22, 20% |

- **The three ways are about equal.** The same line can move by over 20 points from one
  recording to the next, so 19, 17 and 16 do not show that one is better.
- **Prices.** Six different recordings of the price line: two were heard with a wrong
  price (850 as 150, 75 as 65). The line has no ق, so the first two ways gave the same
  recordings; they are counted once.
- **The recogniser makes mistakes too.** Its makers report about 20% of words wrong on
  their own test. So these numbers compare the ways; they are not the voice's true
  error. A person has to listen.
- Not tested: the Cairo spelling together with less variety, and other settings.

## What it means

- Karim starts in writing.
- A voice note could come next: record, let the recogniser listen, and record again if a
  price or a date does not match. Not built, not tested.
- Live calls need a better voice: one trained on recordings with signed consent.
