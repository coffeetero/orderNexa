# Questions for Alpine

## Meeting Monday 2026-11-30

1. **Item Packing Summary: what is "Total Items Sold"?**
   - The old report's cards don't match the orders for the production date they show.
   - Example, Oct 30 AM:

     | Item | Old card | Orders |
     |---|---|---|
     | Kaiser Roll | 12 | 16 |
     | N J Ciabatta Loaf | 61 | 20 |
     | Grissini Plain | 10 | 3 |
     | Brioche Lrg Pull 1" | 23 | 7 |
     | Pump 5 Grain Lrg Canape | 14 | 14 |

   - The new report uses the orders, which also match the old Baker's list.
   - Not explained by: the order date, the day before or after, the week, the month, or the standing orders.
   - What did the old figure count?
2. **Baker's List #2 item numbers.** The old List #2 prints different numbers for some items than List #1 and the item records do, e.g. Ciabatta 4x4 Bagged 002-79 vs 106-08, Pretzel Nugget 005-80 vs 125-45. Where do those numbers come from, and should List #2 show them?
3. **Compound items on the Baker's lists.** The old List #1 listed Sandwich Sample Set (106-13) under Miscellaneous *and* counted its 9 components. The new list counts the components only. Should the set also be listed?
4. **Credit line vs credit memo:** see docs/backlog.md, "Credit line vs credit memo: decide with Alpine".
5. **Items on box 100.** 17 items (8 active) point at old box number 100, which isn't in the old box table. What box is it?
6. **Units with no count.** Box (14 active items), Case (10) and Sample (1): how many pieces does each hold, or are they not counted in pieces? Until set, the Baker's lists count them as 1. They can be set in Admin › Item Setup › Units of Measure.
7. **Pretzel Salt 1LB on the reports.** The old Baker's List #1 listed it (2 Lb under Miscellaneous) but the old Item Packing Summary and Item Category Packing by Customer did not. It is now in a new category, Non Baked Goods (packing yes, baking no), so it shows on the packing reports but not on the Item Packing Summary. Should it be on the Baker's lists, and packed with the customer's order?
8. **Category flags.** All bakery categories are marked Requires Baking and Requires Packing, including RB Bars, RP Toppings, Ckies and RP Cakes. Are any of these bought in (no baking)?

## Next meeting (questions from 2026-12-01)

1. **Leftover stock (backlog 22): customers who must have fresh product.** Leftover items are assumed good for a day or two. Are there customers who must always get product baked that day, so leftovers are never used for them?
2. **Leftover stock: price.** Is an item filled from the previous day's leftovers invoiced at the normal price, or discounted?
3. **Leftover stock: fresh shelf life.** Is the shelf life of leftovers set per item (toppings and slicing change it) or per recipe? It is separate from the spec sheet's shelf life (e.g. 90 days frozen).
4. **Leftover stock: finishing.** Can leftovers be kept unsliced/unwrapped and finished when an order uses them?
5. **Baker's batch tracking (backlog 21): batches or weight?** On the iPad, would the baker record the number of batches made per dough, or the weighed dough?
6. **Emailed orders: how far ahead?** Should emailed orders be refused when the production date is more than 3 days in the future? (owner 2026-12-01, confirm with Alpine before building)
7. **Email orders for all customers?** Would Alpine encourage every customer to email orders in the template (orders arrive priced; staff only approve)? Which customers first? (owner 2026-12-02)
8. **Tom Cat and overflow work.** Alpine bakes for Tom Cat. How would Alpine feel about OrderNexa approaching Tom Cat, and about an overflow network where bigger bakeries send excess orders to smaller OrderNexa bakeries (Alpine could receive work)? (owner 2026-12-02)
9. **Item weights per piece on dozen items.** Weights are per sales unit (e.g. 12507 Pretzel Hamb Scored, DOZ, 1.62 lb). But 10347 Kaiser Barbie Rolls #5 (DOZ, 0.15 lb) and 12545 Pretzel Nugget 1x1 (DOZ, 0.20 lb) look like per-piece weights, so the Baker's Report and Post Orders to Production show 12 times too little dough (3 lb instead of about 36 lb for 20 dozen). Should the weights be the dozen weight, or are these items really sold by the piece (unit PCS)? Are other dozen items the same? (owner 2026-12-03)
10. **Old Packing field → prep options (owner 2026-12-05).** The old item Packing field becomes prep options in the new conversion. Please confirm:
    - **Melba:** is Melba a bread of its own (an item) rather than a prep option? "Melba 1/4"" (5 items) and "Melba Canape 1/4"" (17 items) seem to be separate codes because a different machine slices them. Should Melba be set up as its own items, with only the slicing as a prep option?
    - **Canape 1/2"** (21 items): is Canape a shape (made by the container, so done by the baker) plus 1/2" slicing?
    - **Slicing, Regular, Special** (16, 21 and 5 items): what do these mean? Which prep option, if any, should each become?
    - **None vs Not Sliced** (178 and 87 items): is there any difference, or do both mean no prep option?
