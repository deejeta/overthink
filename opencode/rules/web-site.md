# Pack: web site (content, marketing and static sites)

## Structure and accessibility

- Semantic HTML: one `<h1>`, headings in order, `header`/`nav`/`main`/`footer`
  landmarks. Buttons do things; links go places.
- Every image has `alt` (empty `alt=""` if decorative). Every input has a
  `<label>`. Focus stays visible, and everything works with the keyboard.
- Text contrast at least 4.5:1 (3:1 for large text). Set `lang` on `<html>`.

## Layout

- Mobile-first. No horizontal scrolling at 360 px wide. Images get
  `max-width: 100%; height: auto`. The viewport meta tag is present.
- Don't give text containers fixed heights; content length changes.
- Don't win specificity fights with `!important`; fix the selector. Keep
  `z-index` values on a small, documented scale.

## Performance

- Give `<img>` `width` and `height` (or `aspect-ratio`) so the page doesn't jump.
- `loading="lazy"` only below the fold, never on the hero or main image.
- Size images for how they're shown; prefer WebP/AVIF. Fonts use
  `font-display: swap`. Ship as little JavaScript as the page needs.

## Meta

- Every page: `<title>`, meta description, Open Graph title/description/image,
  and a canonical URL where pages can be reached by more than one path.

## Content and honesty

- Never invent copy, facts, testimonials, prices, names, addresses or contact
  details. Use clearly marked placeholders (`TODO: real address`).
- A form on a static site needs a real endpoint or service. Don't present it as
  working if submissions go nowhere; say so.

## Checks

- In the browser check, also follow every internal link and asset once and
  fail on any 4xx/5xx, and check the 390 px and 1280 px layouts.

## Lessons from reviews (append one line per real mistake: date, what, rule)
