# Built-in functions

Every function a formula can call without declaring it. A function that is not on this page is
one the file defines or declares under `$functions`, or imports with `$import` (SPEC.md, 3.7).

Two kinds are built in:

- **One-word functions** that scripted-yaml adds: `slug`, `snakecase`, `trim`, `plural`, `dig`. Prefer these.
- **FEEL's own functions**, which come with the `feelin` package. Many have names of two or more
  words, written with spaces: `starts with(a, b)`, `string join(list, ", ")`. The spaces are part
  of the name.

Where both exist, write the one-word form: `lowercase(a)`, not `lower case(a)`.

A call always has brackets. A function given a value of the wrong type gives null. A `$functions`
entry or an import may not take the name of a built-in.

Every row below is run by `bun test` and compared with the result beside it.

## Text: one word

Added by scripted-yaml. Each takes one text and gives null for anything that is not text. Prefer these.

| Call | Result |
|---|---|
| `trim("  Summer Sale ")` | `"Summer Sale"` |
| `lowercase("Summer Sale")` | `"summer sale"` |
| `uppercase("Summer Sale")` | `"SUMMER SALE"` |
| `capitalize("summer sale")` | `"Summer sale"` |
| `slug("Summer Sale: 50% off!")` | `"summer-sale-50-off"` |
| `snakecase("order lineItems")` | `"order_line_items"` |
| `kebabcase("order lineItems")` | `"order-line-items"` |
| `camelcase("order line_items")` | `"orderLineItems"` |
| `pascalcase("order line_items")` | `"OrderLineItems"` |
| `titlecase("order line_items")` | `"Order Line Items"` |

## Display: one word

Added by scripted-yaml for the words a message shows around a number or a list. Each gives null for a value of
the wrong type. Write `plural(n, "commit")`, not `if n = 1 then "1 commit" else string(n) + " commits"`.
`plural` knows English plurals; give the plural form as a third argument for any other word. A count of
zero is still a count: `if n > 0 then "Push " + plural(n, "commit") else "Push"`.

`relative(when)` says when a moment is, seen from now: "5 minutes ago", "yesterday", "in 3 days". It takes a
FEEL date or date and time, an ISO text, or a JS `Date` the application passes; a second argument replaces now.
A date counts in whole days. A date and time without a zone is read in the zone of the other side, else the
system's. Without a second argument the result changes as time passes, as `now()` does.

| Call | Result |
|---|---|
| `plural(1, "commit")` | `"1 commit"` |
| `plural(3, "commit")` | `"3 commits"` |
| `plural(0, "commit")` | `"0 commits"` |
| `plural(2, "category")` | `"2 categories"` |
| `plural(2, "child")` | `"2 children"` |
| `plural(2, "Stück", "Stück")` | `"2 Stück"` |
| `sentence(["NL", "BE", "DE"])` | `"NL, BE and DE"` |
| `sentence(["card", "paypal"], "or")` | `"card or paypal"` |
| `sentence(["NL"])` | `"NL"` |
| `truncate("Summer Sale: 50% off everything", 12)` | `"Summer Sale…"` |
| `truncate("Summer Sale", 12)` | `"Summer Sale"` |
| `fixed(12.5, 2)` | `"12.50"` |
| `fixed(2.345, 0)` | `"2"` |
| `grouped(1234567.5, 2)` | `"1,234,567.50"` |
| `grouped(1234567)` | `"1,234,567"` |
| `ordinal(1)` | `"1st"` |
| `ordinal(22)` | `"22nd"` |
| `ordinal(13)` | `"13th"` |
| `relative(date("2026-11-22"), date("2026-11-25"))` | `"3 days ago"` |
| `relative(date("2026-11-24"), date("2026-11-25"))` | `"yesterday"` |
| `relative(date("2026-12-28"), date("2026-11-25"))` | `"next month"` |
| `relative(date and time("2026-11-25T14:25:00"), date and time("2026-11-25T14:30:00"))` | `"5 minutes ago"` |
| `relative("2026-11-27T14:30:00Z", "2026-11-25T14:30:00Z")` | `"in 2 days"` |
| `relative(today())` | `"today"` |

## Text: from FEEL

Positions start at 1. `replace` and `matches` take a regular expression: keep those out of a rule file when you can,
and pass a function from the application instead.

| Call | Result |
|---|---|
| `string(42)` | `"42"` |
| `string length("checkout")` | `8` |
| `substring("release/2.4", 9)` | `"2.4"` |
| `substring("release/2.4", 1, 7)` | `"release"` |
| `substring before("release/2.4", "/")` | `"release"` |
| `substring after("release/2.4", "/")` | `"2.4"` |
| `contains("staging.shop.io", "staging")` | `true` |
| `starts with("release/2.4", "release/")` | `true` |
| `ends with("README.md", ".md")` | `true` |
| `split("a,b,c", ",")` | `["a","b","c"]` |
| `string join(["a", "b", "c"], ", ")` | `"a, b, c"` |
| `replace("2024-01-05", "-", "/")` | `"2024/01/05"` |
| `matches("release/2.4", "^release/")` | `true` |
| `upper case("checkout")` | `"CHECKOUT"` |
| `lower case("CHECKOUT")` | `"checkout"` |

## Numbers

`number` is FEEL's, made lenient by scripted-yaml so that it reads what a person types: a number is
itself, and text that is not a number as a whole gives the first number in it. Text without one, and
empty text, give null. Thousands separators are read only when named: `number("1,000", ",", ".")`.

| Call | Result |
|---|---|
| `number("42") + 1` | `43` |
| `number("12 tests")` | `12` |
| `number("12.7")` | `12.7` |
| `number("~5")` | `5` |
| `number("-3 items")` | `-3` |
| `number("issue-5")` | `5` |
| `number(12)` | `12` |
| `number("none")` | `null` |
| `number("")` | `null` |
| `number("1.000,5", ".", ",")` | `1000.5` |
| `decimal(3.14159, 2)` | `3.14` |
| `floor(2.7)` | `2` |
| `ceiling(2.1)` | `3` |
| `abs(-5)` | `5` |
| `round up(2.341, 2)` | `2.35` |
| `round down(2.349, 2)` | `2.34` |
| `round half up(2.345, 2)` | `2.35` |
| `round half down(2.345, 2)` | `2.35` |
| `modulo(17, 5)` | `2` |
| `sqrt(16)` | `4` |
| `exp(0)` | `1` |
| `log(1)` | `0` |
| `odd(3)` | `true` |
| `even(3)` | `false` |

## Lists

Positions start at 1. `sum`, `min`, `max` and `mean` of an empty list are null.

| Call | Result |
|---|---|
| `count([10, 20, 30])` | `3` |
| `sum([10, 20, 30])` | `60` |
| `min([10, 20, 30])` | `10` |
| `max([10, 20, 30])` | `30` |
| `mean([10, 20, 30])` | `20` |
| `median([10, 20, 60])` | `20` |
| `mode([1, 2, 2, 3])` | `[2]` |
| `stddev([2, 4, 4, 6])` | `1.632993161855452` |
| `product([2, 3, 4])` | `24` |
| `all([true, false])` | `false` |
| `any([true, false])` | `true` |
| `list contains(["a", "b"], "b")` | `true` |
| `index of(["a", "b", "a"], "a")` | `[1,3]` |
| `sublist(["a", "b", "c", "d"], 2, 2)` | `["b","c"]` |
| `append(["a"], "b", "c")` | `["a","b","c"]` |
| `concatenate(["a"], ["b", "c"])` | `["a","b","c"]` |
| `insert before(["a", "c"], 2, "b")` | `["a","b","c"]` |
| `remove(["a", "b", "c"], 2)` | `["a","c"]` |
| `list replace(["a", "b", "c"], 2, "x")` | `["a","x","c"]` |
| `reverse(["a", "b", "c"])` | `["c","b","a"]` |
| `union(["a", "b"], ["b", "c"])` | `["a","b","c"]` |
| `distinct values(["a", "b", "a"])` | `["a","b"]` |
| `flatten([["a"], ["b", ["c"]]])` | `["a","b","c"]` |
| `sort([3, 1, 2], function(a, b) a < b)` | `[1,2,3]` |

## Maps

FEEL calls a map a context. `dig(map, key)` is the one-word name of `get value(map, key)`: the value
under a key known only when the formula runs, `dig(states, current)`. Both give null for a key that
is not there, or for a map that is null.

| Call | Result |
|---|---|
| `dig({ free: 0, team: 12 }, "team")` | `12` |
| `dig({ free: 0, team: 12 }, "gold")` | `null` |
| `dig(null, "team")` | `null` |
| `get value({ free: 0, team: 12 }, "team")` | `12` |
| `get entries({ free: 0, team: 12 })` | `[{"key":"free","value":0},{"key":"team","value":12}]` |
| `context([{ key: "a", value: 1 }, { key: "b", value: 2 }])` | `{"a":1,"b":2}` |
| `context put({ a: 1 }, "b", 2)` | `{"a":1,"b":2}` |
| `context merge([{ a: 1 }, { b: 2 }])` | `{"a":1,"b":2}` |

## Logic

`not` is a function. `is` compares two values of the same type.

| Call | Result |
|---|---|
| `not(true)` | `false` |
| `is(1, 1)` | `true` |

## Missing values

`presence(a, b, …)`, added by scripted-yaml, gives the first value that is present, as Rails' `presence`:
not null, not empty or blank text, not an empty list or map. `false` and `0` are present. It gives null
when none is. Write `presence(vars.URL, vars.DEPLOY_URL)`, not `if vars.URL != null then vars.URL else vars.DEPLOY_URL`.

| Call | Result |
|---|---|
| `presence(null, 200)` | `200` |
| `presence("", "  ", "staging")` | `"staging"` |
| `presence([], ["a"])` | `["a"]` |
| `presence(0, 5)` | `0` |
| `presence(false, true)` | `false` |
| `presence(null, null)` | `null` |

`positive(value, default)` reads a count a person typed: the whole number in it, at least 1, or the
default when there is none. It has no upper limit. Write `positive(vars.LIMIT, 200)`, not a chain of
`max`, `floor` and `presence`.

| Call | Result |
|---|---|
| `positive("50 issues", 200)` | `50` |
| `positive(50, 200)` | `50` |
| `positive("12.7", 200)` | `12` |
| `positive("0", 200)` | `1` |
| `positive("-5", 200)` | `1` |
| `positive("5000", 200)` | `5000` |
| `positive(null, 200)` | `200` |
| `positive("none", 200)` | `200` |
| `positive(null)` | `null` |

## Dates and times

`now()` and `today()` give the current moment and day. A date is shown here through `string`.

| Call | Result |
|---|---|
| `string(date("2026-11-25"))` | `"2026-11-25"` |
| `string(date(2026, 11, 25))` | `"2026-11-25"` |
| `string(time("14:30:00"))` | `"14:30:00"` |
| `string(date and time("2026-11-25T14:30:00"))` | `"2026-11-25T14:30:00"` |
| `string(date("2026-11-25") + duration("P5D"))` | `"2026-11-30"` |
| `string(duration("P1DT12H"))` | `"P1DT12H"` |
| `string(years and months duration(date("2025-01-01"), date("2026-03-01")))` | `"P1Y2M"` |
| `string(@"2026-11-25")` | `"2026-11-25"` |
| `date("2026-11-25").year` | `2026` |
| `day of week(date("2026-11-25"))` | `"Wednesday"` |
| `day of year(date("2026-11-25"))` | `329` |
| `month of year(date("2026-11-25"))` | `"November"` |
| `week of year(date("2026-11-25"))` | `48` |
| `today() >= date("2026-01-01")` | `true` |
| `now() != null` | `true` |

## Ranges

Each compares two ranges, or a point and a range. `[1..5]` holds both ends; `(1..5)` holds neither.

| Call | Result |
|---|---|
| `before(1, [2..5])` | `true` |
| `after(9, [2..5])` | `true` |
| `meets([1..3], [3..5])` | `true` |
| `met by([3..5], [1..3])` | `true` |
| `overlaps([1..4], [3..6])` | `true` |
| `includes([1..5], 3)` | `true` |

FEEL names eight more range functions that `feelin` does not implement: `overlaps before`,
`overlaps after`, `finishes`, `finished by`, `during`, `starts`, `started by` and `coincides`.
A formula that calls one is a validation error.

## Text shaping is not a business rule

A file holds what its owner changes: conditions, thresholds, tables, texts. How a title becomes a
slug is not one of those. Use a one-word function from the first table. For any other
transformation, do not build it from `replace` and regular expressions in the file: declare a
function under `$functions` without `!` and pass it from the application, or pass the finished
value as a variable.

```yaml
$functions:
  branchName(url):
    about: The branch name for an issue URL.

branch!: branchName(vars.ISSUE_URL)
```
