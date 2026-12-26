# Exported dates are a day late

Tasks finished after 4 p.m. get the next day's date when the list is exported to CSV.

## Cause

`toISOString()` gives the time in UTC, eight hours ahead of San Francisco.

## Fix

```ts
// It was task.finishedAt.toISOString().slice(0, 10)
const day = task.finishedAt.toLocaleDateString("sv-SE", {
  timeZone: "America/Los_Angeles",
});
```

## Checked

- [x] One task at 3:59 p.m. and one at 4:00 p.m.
- [x] The last day of a month and of a year
- [ ] Export last week's list again
