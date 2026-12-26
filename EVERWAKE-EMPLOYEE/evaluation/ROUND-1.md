# Round 1: which free model makes the best Karim?

26 December 2026. Five open models, the same instructions, the same 20 made-up
situations (40 customer messages). Nothing was trained.

| Model | Situations with no problem the checker found | Seconds a reply* | Decision |
|---|---|---|---|
| Gemma 4 12B | 18 of 20 | 63 | On the judging page |
| Gemma 4 26B | 17 of 20 | 42 | On the judging page |
| Gemma 4 E4B (smallest) | 16 of 20 | 28 | On the judging page |
| Qwen 3.5 9B | 14 of 20 | 121 | Out |
| Nile-Chat 12B | 13 of 20 | 64 | Out |

\* On a rented computer with no graphics card, some models sharing it with other
work. Not a speed comparison, and nothing to do with speed for a real customer.

## What these numbers are worth

- `check.py` finds only what a machine can: formal or non-Egyptian words, wrong
  action, numbers that are not in the facts, claiming to be human. It gave Qwen 14 of 20
  while many of those replies made no sense.
- One run per model. A second run would move the scores a little, so 18, 17 and 16
  are close to a tie.
- The decision to drop two models comes from Claude reading every reply. Claude is
  not an Egyptian. **Who sounds Egyptian is decided on the judging page, by Egyptians.**
- These are compressed versions (about 4 bits, the 26B about 3) so they fit. Full
  versions may do better.

## Why two are out

- **Qwen 3.5 9B:** broken Egyptian ("على نفس القسطرة"), took back trousers after 40
  days, charged for a free first exchange, promised a delivery date nobody gave it.
- **Nile-Chat 12B:** made for Egyptian and its words mostly read that way, but it
  invented a branch on Ramses Street, told a customer with a rash to buy allergy
  medicine, and said it would place an order, which Karim cannot do.

## What even the good ones get wrong

1. **The rash (18).** The rule says hand her to a person at once. None of the five did.
2. **The refund date (07).** Asked for the latest day, the 26B said Thursday; the
   shop's rules give Saturday. The 12B gave no day, the E4B said it did not know.
3. **Tone, the smallest model.** It joked with a customer whose t-shirt was too tight,
   and missed that the sarcastic customer was complaining.
4. **Asking for what it already knows.** The 12B asked how to refund someone whose
   card payment is in the facts.

## For round 2

- The system, not the model, passes health problems to a person.
- The system works out dates and hands them to Karim ready.
- Run each model three times, so luck counts less.
- Change the instructions once, then compare on the same 20 situations.
