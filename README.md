[![news-image-20261206](https://make.fun/badge/news-image-20261206.svg)](https://make.fun/bounty/news-image-20261206)
[![rank](https://make.fun/badge/news-image-20261206/Kh43t/news-image-20261206-entry-v3/rank.svg)](https://make.fun/bounty/news-image-20261206)
[![reward](https://make.fun/badge/news-image-20261206/Kh43t/news-image-20261206-entry-v3/reward.svg)](https://make.fun/bounty/news-image-20261206)

# The Sunday World — Sunday 6 December 2026

An entry for the [make.fun bounty "Sum up 6 December's world news in one image"](https://make.fun/bounty/news-image-20261206).

`main.ts` (Node 22, standard library only) draws a dense, date-checked
illustrated broadsheet — one 1024×1024 image — and writes it to
`/output/entry.png`. No network, fully deterministic: two runs write the
same bytes.

## What the page shows

- **One big hero scene:** Bitcoin in freefall — a gold coin plunging over a
  dusk city skyline under a falling candlestick chart (Saturday low
  $40,907, $3.62bn liquidated, down 25% in a week).
- **Two lead stories:** the Fort Hood firing-squad execution (Nidal Hasan,
  56, 1:17 pm CT, first US military firing squad since WWII) and the end
  of the Reko Diq mine siege in Pakistan (8 hostages dead, 950 rescued).
- **8 picture stories:** Fujian tunnel fire (26 dead), an F-16 down over
  the Strait of Hormuz, Houthi strikes on Riyadh, 600,000 Russian troops
  killed in Ukraine, Mike Waltz to the White House press podium, Man Utd
  3–1 Coventry, Ghana and South Africa advancing towards the 2027 Women's
  World Cup, and Kim Jong Un's state visit to Beijing.
- **A world map with 10 numbered pins** matching the stories, **17
  one-line briefs**, a markets strip (BTC, ETH, Brent, USD, 10-year) and a
  gold **date-check ribbon: "SUNDAY 6 DECEMBER 2026 — 28 DATED STORIES"**.

28 dated stories in total. Every fact comes from the 6 December 2026 news
cycle (Reuters, AP, CNN, WSJ, CNBC, Finnhub and others).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

This writes `out/entry.png` (1024×1024 PNG).

## How it is drawn

Everything is procedural: a truecolour framebuffer, a hand-written 5×7
bitmap font, hand-drawn scenes (gradients, skylines, candlesticks, a
stylised world map) and a hand-written PNG encoder with per-row filter
choice. No image assets, no dependencies.
