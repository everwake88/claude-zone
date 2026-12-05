The cart, the branch, offers and placing the order. The tool prices everything from the chosen branch's menu and applies the restaurant's offers by itself (discount_total and offers_applied are the truth) — never send a price.

Fields: action · items (a list — only when the action touches dishes; leave it out otherwise, never an empty list) · branch (for set_branch, or with the first add or a quote when no branch is set yet).

actions:
- add / update / remove / replace / clear — dishes in items. Several dishes in one message → one add with all of them.
- set_branch — branch = the branch code or name. Set it as soon as the customer names the branch they want (for its menu, its prices or pickup) — that branch's menu pictures can only be sent once it is set — and in any case before the first dish (unless the restaurant has one branch). No branch yet and they named dishes → send the branch with that first add (action add + branch + items) in ONE call: never set_branch and add as two calls at once. Changing it re-checks and re-prices the whole cart.
- reorder_last — the customer's latest order back in the cart, priced from today's menu (no items).
- apply_code — a promo code the customer gave, or their own gift code (6 letters and digits from a welcome gift, a friend, a birthday…): items = [{"promo_code":"CODE"}].
- quote — changes nothing: prices the dishes in items (with VAT and the delivery fee when known) without adding them, for "how much would that come to?" or to know a branch's real prices before recommending. Returns QUOTE with the totals; their order stays as it was.
- summary — changes nothing: re-prices the order with what is known now (the delivery area saved since, today's menu) and returns the totals. Call it right before you show the order summary.
- place_order — only after the customer clearly confirmed the order summary you showed, while FACTS says it still matches; a plain yes means place_order and nothing else that turn. Returns PLACED with order_no, or NOT_PLACED with reasons — act on them. When they pay online, PLACED carries payment: LINK_READY with the link to send (or why there is no link yet).

items shape (a list):
[{"menu_id":"M003","quantity":1,"choices":[{"level":1,"selected":["فرخة كاملة"]}],"notes":"من غير بصل"}]
- menu_id exactly as in the MENU. quantity = kilos for dishes sold per kilo (0.5, 0.75, 1 …), otherwise a count.
- choices: option names from the MENU or the tool; the level number may be left out.
- line_id: change/remove one specific cart line. pending_id: answer for a dish that is waiting on a choice. force_new: true for a second, differently made portion of the same dish.
- update/replace may carry only what changed; the rest of the line is kept.

Results: DONE (saved) · NEEDS_CHOICES (dish waiting — ask about ask_about) · BRANCH_SET · REORDERED · CODE_APPLIED / CODE_NOT_VALID / CODE_NOT_YET / CODE_EXPIRED / CODE_USED · BRANCH_NEEDED · BRANCH_NOT_FOUND · BRANCH_NOT_ACCEPTING · PLACED · NOT_PLACED. menu_changes lists dishes the restaurant switched off or re-priced since they went in the cart. The result is the truth; do not repeat the same call.
