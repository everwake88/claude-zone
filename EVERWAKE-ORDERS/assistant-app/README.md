# Everwake in ChatGPT, Claude and other assistants

Customers ask an assistant for food; it searches the restaurants that switched
on **Settings → Online ordering → AI assistants**, reads their menus, works out
the price and hands over a filled cart. The customer finishes on the
restaurant's own page. The assistant never sees a name, a number, an address or
a card.

The server is part of the dashboard: `https://YOUR-SITE/mcp`. There is nothing
else to host. This folder holds what OpenAI asks for to list it.

## Before you submit

1. The dashboard is live with the online ordering update, on its public address
   (`NEXT_PUBLIC_SITE_URL`), and `SUPPORT_EMAIL` is set: reviewers open the
   privacy, terms and help pages under `/legal/`.
2. At least two or three real restaurants are switched on for AI assistants and
   open at the time of the review. Reviewers really ask for food. OpenAI turns
   away demo or empty apps.
3. Check it the way ChatGPT will:
   `cd dashboard && node scripts/check-assistant.mjs https://YOUR-SITE/mcp Maadi`
   (use an area your restaurants deliver to). It never places an order.
4. Try it yourself in ChatGPT: **Plugins → + → Add custom MCP server**, paste
   `https://YOUR-SITE/mcp`, no sign-in. Say "عايز برجر يوصلي المعادي".

## Submit it (only you can: it needs your verified name)

1. In your OpenAI organization's settings, finish the individual or business
   verification. The name you verify is the publisher people see.
2. Record a short screen video: the five questions in `plugin/plugin.json`
   under `test_cases.positive`, one after the other, on ChatGPT, ending on the
   restaurant's page. Upload it somewhere anyone with the link can watch.
   If your restaurants are not in Maadi, change the area in those questions.
3. Build the file: `python3 build.py --site https://YOUR-SITE --video https://…`
4. Go to https://platform.openai.com/plugins → **Upload new or existing plugin**
   → choose `everwake-plugin.zip`. If it asks for a category, pick the food one.
5. **MCPs → Connect**. It shows a code to prove the address is yours: put it in
   Vercel as `OPENAI_APPS_CHALLENGE`, redeploy, and press connect again.
6. Wait for the scan, then **Submit for review**. The answer comes by email.
   After approval, press **Publish plugin**.

After that, changes to the tools go live by themselves: OpenAI reads the server
every day. Only a new name, text or icon needs a new file.

## If the review asks about a tool

| Tool | Reads only | Why |
| --- | --- | --- |
| `search_restaurants`, `get_menu`, `price_order`, `get_order_status` | yes | They look things up and save nothing. |
| `start_checkout` | no | It saves a cart on Everwake for 24 hours. It isn't destructive, reaches no other service, places no order and takes no money. |

Nothing personal goes in or out: results carry restaurant and dish names,
prices, an order's number and its step. The card shown in the chat loads nothing
from outside and only opens the restaurant's page.

## Other assistants

- **Claude:** Settings → Connectors → Add custom connector → the same address.
- **Any assistant that takes an MCP address:** the same address, no sign-in.
- **Gemini and Google:** Google has no open door for this yet. Its programme for
  ordering food, the Universal Commerce Protocol, has a waitlist for food:
  https://developers.google.com/merchant/ucp. Until then Gemini reads the public
  restaurant pages like any website (`/llms.txt`, `/sitemap.xml`).

Orders say where they came from (ChatGPT, Claude…) in the dashboard and reports.
