# Everwake Employee: Karim

An AI customer service employee who talks like a real Egyptian. He says openly
that he is an AI. The first job is a clothing shop.

**The test he has to pass:** a job interview against real customer service people.
The judges know some candidates are AI, not which ones. Then a trial shift, where
we count problems solved, mistakes, and anything he made up.

## Where it stands

| Part | State |
|---|---|
| Personality and rules (`brain/persona.md`) | First version, in its first test |
| A made-up shop to work in (`brain/shop.md`) | Done: no real shop, customer or order |
| 20 situations, 40 customer messages (`evaluation/situations.json`) | Done |
| Open models compared (`evaluation/results/`) | Round 1 is running; replies are saved as each model finishes |
| Blind judging page (`evaluation/judge.template.html`) | Built and tried with stand-in replies; waiting for the real ones |
| Voice (`voice/`) | A free Egyptian voice, nothing trained. It still gets some words and one price wrong |
| Podcast consent (`podcasts/consent.md`) | Draft form; a lawyer reads it before the first signature |
| Real orders and returns (tools), voice notes, phone calls, training | Not started |

Nothing here has been trained. It is open models with a good set of instructions.

## Try it

Needs Python 3 and a model to talk to. Either one on your own computer
(LM Studio or Ollama, both free) or one on OpenRouter. So far we have only run it
against llama.cpp's server, so the first try with any of these may need a small fix.

```sh
# on your computer: start Gemma 4 E4B or 12B in LM Studio, then
python3 evaluation/run.py --name my-test --url http://127.0.0.1:1234/v1 --model <the model's name>

# on OpenRouter: put the key in the terminal, never in a file
export OPENROUTER_API_KEY=...
python3 evaluation/run.py --name my-test --url https://openrouter.ai/api/v1 --model google/gemma-4-31b-it:free

python3 evaluation/check.py -v                                  # mistakes a machine can find
python3 evaluation/make_page.py --round 2 my-test gemma-4-12b   # the page people judge on
```

Free online models may keep what you send them. Made-up customers only.

The voice: see the top of `voice/say.py`.

## The rules we keep

- He never claims to be human, and never invents a price, a date or an order.
- We train only on recordings with a written yes from the owner **and** from
  everyone who speaks in them (`podcasts/consents.csv`).
- We copy only the voice of someone who agreed in writing.
- A change to his personality counts only if he does better on the same 20 situations.
- Model files, recordings, signed forms and keys never go in this repository.
