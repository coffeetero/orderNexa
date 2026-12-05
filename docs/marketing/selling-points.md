# OrderNexa: selling points, marketing and strategies

Living list of what makes OrderNexa worth buying and how to sell it. Mark each item **Built**, **Planned** or **Idea**. Started 2026-12-02 from conversations with the owner.

## Selling points

### Email orders (Built, 2026-12-01)
- Customers email their order file (CSV, Excel or PDF in the standard layout) to the bakery's order address. OrderNexa reads it, finds the customer from the sender's email, prices the order from the customer's pricing book and leaves it waiting for approval. Staff only check and approve.
- No accounts for customers: a registered email address and the template are enough. A contact can send from work and home addresses; contacts don't have to be users.
- Multi-location customers: one account, many departments; each line names its Dept/Event, and a sender only orders for the places they are registered for.
- Fewer phone calls, less typing, fewer misheard numbers. The customer's own file is kept with the order for disputes.
- Unregistered senders are rejected and listed; staff can register the sender and import in one click.
- Pitch: "Train your customers to email their orders. You approve them; nobody retypes anything."

### Keyboard-first order entry: "/" commands (Built, 2026-12-03)
- In Enter Orders, typing "/" in the Customer box opens a command list; Enter runs it. The clerk never leaves the keyboard.
- Jump the production slot: /t, /tm, /y (today, tomorrow, yesterday), /mon … /sun, /1204 or /1204am, /+3 (days from the date shown).
- Open an order by number: /o5360 (order), /i545617 (invoice), /po12345 (customer PO); /s searches existing orders; /clear starts over.
- Client feedback (Alpine, 2026-12-05): the client loved it.
- Pitch: "Phone in one hand, keyboard in the other: change the day, pull up an invoice or a PO without touching the mouse."

### Works through outages (Built for cloud; Planned for local failover)
- The cloud runs in data centres with generators and direct connections to the internet backbone: the last thing to go down.
- Regional power cut at the bakery: they can't bake, but staff can keep taking orders on an iPad over cellular or from home, scheduled for when the ovens are back. Emailed orders keep arriving and wait for approval.
- Planned (local install): a live read-only copy on a machine at the bakery. If the internet fails while the power is on, "Switch to local" freezes the cloud, staff keep entering orders, invoicing, taking payments and printing; setup stays locked. Sync Up pushes the outage's transactions back to the cloud. See memory `local-failover-direction`.
- Idea: progressive web app on the iPad saves orders when there is no signal at all and sends them when it returns.

### Price below the cost of switching (Strategy)
- $99/month, unlimited users; support only if wanted, at $150/hour. Bigger bakeries spend $120k+/year on comparable systems.
- Ideas can't be protected, so stay cheap enough that copying or leaving isn't worth it.
- Local (on-site) version for bakeries that won't use the web: Idea, around $30k, with email orders via a secure tunnel or their own mailbox.

### Built for bakeries of $2M–$10M (Strategy)
- Designed with a working bakery (Alpine, ~$2M/year): production runs, cutoffs, standing orders, prep options, delivery routes, health checks, nutrition labels.
- Reliability first; desktop 1920×1080 and iPad layouts.

## Ways in (strategies)

### Low tier for single features (Idea)
- A small bakery buys the lowest tier just for email orders and/or nutrition facts, with light setup (customers, items, pricing books).
- They download all emailed orders in a layout their current system imports, so they don't have to switch on day one. Once the orders flow through OrderNexa, switching the rest is easy.

### Aggregators (Idea)
- Aggregators order through a free multi-bakery portal and pull more bakeries in. Never any cross-bakery data.

### Shared purchasing (Idea)
- Tenants pool purchasing power; keep purchasing items comparable across tenants.
- Same path as the plants (owner 2026-12-02): start inside one company — two locations buy from the same vendor as one larger order, delivered to each plant — then extend to partner bakeries pooling with each other, opt-in, seeing only the pooled order.

### Switch which location bakes (Idea, owner 2026-12-02)
- One bakery with two plants (e.g. 90 miles apart): move a production run, or chosen orders, from one location to the other with a click when a plant loses power, an oven fails or demand peaks. Production, packing and delivery sheets follow the orders to the plant that bakes them.
- Simpler than partner bakeries: one tenant, the same items, recipes and prices, so no item mapping and no data sharing between companies. Needs a production location on runs/orders and per-plant capacity.
- This is also the first step towards backup partners.

### Overflow network: big bakeries send excess to smaller ones (Idea, owner 2026-12-02)
- A bigger bakery (first target: Tom Cat, already a customer of Alpine) directs orders beyond its capacity to smaller partner bakeries instead of expanding its plant. Not only outages: peaks and big one-off orders.
- If all are on OrderNexa, the hand-off is a click: the overflow arrives at the partner as an order (like an emailed order, waiting for approval), produced and invoiced back to the big bakery. Smaller bakeries gain steady extra volume; the big one gains capacity without capital.
- Selling angle to the big bakery: "Grow without building." Selling angle to small bakeries: "Join OrderNexa and get overflow work."
- Ask Alpine first: they already bake for Tom Cat, so check how they feel before approaching Tom Cat (client question 8).

### Sourcing products from other bakeries (Idea, owner 2026-12-02)
- Not only capacity: when a customer asks for a product a bakery won't make in small batches, it sources it from another bakery instead of saying no. Bakeries already do this all the time (Alpine does; Tom Cat buys from Alpine, about $16k in 2026, steady daily orders, at its peak $69k in 2012).
- On OrderNexa this is just an order between two tenants: the buying bakery's purchase becomes the supplying bakery's sales order, priced from its pricing book, no retyping on either side.
- Growth lever: a bakery tells the bakeries it trades with "subscribe to OrderNexa and get 15% off". Every trading pair pulls the other one in.

### Referral pricing (Strategy, owner 2026-12-02)
- Ideas to refine. Full tier with the network features: around $1,500/month. Alpine (first customer) pays a $1,000/month retainer now and $1,500 once in production, including care of its machines and website.
- OrderNexa funds the discount: when a member brings a new client, both get 15% off. Each further referral gives the referrer another 15%. Example: Alpine brings Tom Cat → Alpine and Tom Cat 15% off; Tom Cat brings another bakery → Tom Cat another 15%, the new bakery 15%.
- A discount lasts as long as the recruited company stays (and it is in their interest to stay).
- The discount could apply to the subscription, or instead to conversion (moving their data in) and consulting hours.
- Free tier for bakeries with sales below about $500K/year (threshold to be decided). Small bakeries join free, take part in the network (overflow and sourcing work, backup) and grow into a paid tier.
- Price ladder (owner 2026-12-02): "come play with it, use it". Once it lowers their cost to operate, they move up: $95, $295, $795 a month, up to the full tier. Free users cost little to carry (documents, recipes, a year of nutrition facts and email orders) as long as they don't slow other tenants down, so each tenant gets limits (storage, emails, imports) that keep free use cheap and fair.
- History by tier (owner 2026-12-02): applies to all records: invoices, orders, purchase orders, contracts and stored documents. The free version keeps one year; paid tiers keep 7 years (covers tax record keeping); the $695 tier keeps 20 years (Alpine has 30). Older records could be archived rather than deleted, so upgrading brings them back.
- To settle: a cap on stacked discounts, add vs compound, and what each step of the ladder includes.

### Tom Cat as the first network client (Idea, owner 2026-12-02)
- Tom Cat already buys from Alpine. Features that help them work together: Tom Cat's purchase orders arrive at Alpine as sales orders, pooled orders, overflow and sourcing — with neither ever seeing the other's customers or sales. Each sees only the orders between them.

### Who the network ideas are for (owner 2026-12-02)
- Backup partners and pooled purchasing are for small to medium bakeries, not $10M+ operations: the small ones have no second plant to fall back on and no buying power alone, so the network gives them what big bakeries already have.

### Backup bakery partners (Idea, owner 2026-12-02)
- Two OrderNexa bakeries agree to back each other up during an outage (power, oven failure), when the partner has capacity.
- During an outage the bakery hands chosen orders (production runs) to its partner: the partner sees only those orders as production and packing sheets, mapped to its own items. Nothing else crosses over; sharing is opt-in per agreement and per hand-off, consistent with "never cross-bakery data" by default.
- To work out: item mapping between bakeries (recipes and sizes differ), who invoices the customer (likely the original bakery, with the partner billing it), delivery, labels and branding, and how capacity is shown.
- A network effect: the more bakeries on OrderNexa nearby, the safer each one is.

### Trial and tour (Planned)
- A synthetic demo bakery copied per prospect as a free trial, an in-app guided tour and YouTube videos.
- No call and no information needed (owner 2026-12-02): a prospect opens the demo and plays with it straight away. Anonymous demos hold made-up data only and reset or expire; keeping their own data needs a sign-up.

### Your data is yours: export and import everything (Planned, owner 2026-12-02)
- A bakery can export all its data at any time and import it back later: leave and return without losing anything, restore after an emergency, or move to the local version (~$30k licence: use it as they please, but not resell it).
- Removes the fear of lock-in, which makes "come play with it" easier to say yes to.
- Needs one complete, versioned export format and an import that reads older versions.

### First 6 months with no limits (Strategy, owner 2026-12-02)
- A new bakery gets every feature with no limits for its first 6 months, so it sees the whole system working on its own data before choosing a tier. After that, the features that are free for a year stay free and everything else follows the chosen tier.

### Free for a year (Strategy, owner 2026-12-02)
- Some features are free for a year for every bakery, e.g. nutrition facts and email orders: easy to start, useful on day one, and they bring real data (customers, items, prices) into OrderNexa.

## Talking points for Alpine
- Encourage customers to send orders by email: register their sending emails ("Approved to send orders" on the contact), give them the template and the order address, explain production date/time per line, Dept/Event and cutoffs.
