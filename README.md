# TripSplit — interactive prototype

A clickable, fully functional prototype of **TripSplit**, a group travel expense splitter.
Built to validate the feature's user experience *before* development and gather early feedback.

> **🔗 Live prototype:** https://sohananand.github.io/userflow/

## The core user journey

| # | Screen | What you can do |
|---|--------|-----------------|
| 1 | **My Trips** | See your trips with destination, members, and total spent. |
| 2 | **Create trip** | Enter a name, destination, dates, and add members as chips. |
| 3 | **Trip dashboard** | View total spent, the expense list, and live balances. |
| 4 | **Add expense** | Log a cost, choose who paid, pick who splits it — with a live per-person preview. |
| 5 | **Settle up** | Get the minimal set of "who pays whom" payments and mark them settled. |

## Interactive elements

- Multi-screen navigation (every button routes between screens)
- Forms with validation (trip creation, expense entry)
- Dynamic member chip input (add / remove)
- **Live calculation** — per-person split preview and automatic balance recomputation
- Mark-as-settled state change with toast confirmation
- State persists in `localStorage`, so the prototype remembers your trips across refreshes

## Tech

Zero build step — plain static files served as-is:

- `index.html` — app shell, top nav, footer, toast
- `app.js` — state, screen rendering, navigation, the balance + settle-up math, persistence
- `styles.css` — small custom layer on top of Tailwind (loaded via CDN)

## Run locally

Any static server works. For example:

```bash
python -m http.server 8000
# then open http://localhost:8000
```

Use **Reset demo data** in the footer to restore the original sample trip at any time.
