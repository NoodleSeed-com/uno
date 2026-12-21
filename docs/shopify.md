# Connect a Shopify store

Uno lets a visitor browse a product, compare variants, read the store’s published policies and review a cart. Checkout happens on the merchant’s site. Delivery status has a separate email verification flow. Configure only the features your store needs.

## 1. Choose how to connect

Create a private [Storefront API connection](https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/getting-started) for a development store. Publish a few products to that storefront. Use the permanent `.myshopify.com` domain. Grant `unauthenticated_read_product_listings` and `unauthenticated_read_product_inventory` for catalog and stock details. [Shopify lists scopes by feature](https://shopify.dev/docs/api/usage/access-scopes).

Set these variables only on the app service. Keep all keys outside Git and restrict access to the configuration file. Every secret must contain at least 16 printable characters without whitespace.

**One merchant per installation**  
These credentials make the same store available to every workspace. Use this mode only when all workspaces belong to the same merchant.

```dotenv
SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
SHOPIFY_STOREFRONT_PRIVATE_TOKEN=
SHOPIFY_API_VERSION=2026-07
SHOPIFY_CART_ENABLED=0
SHOPIFY_ORDER_READ_TOKEN=
SHOPIFY_ORDER_MAIL_URL=
SHOPIFY_ORDER_MAIL_TOKEN=
```

**Multiple merchants**  
Create the workspaces first. Copy each workspace ID from **Connections → Shopify**. Set `SHOPIFY_STORES_JSON` to a single-line JSON object keyed by those IDs. Here is its shape in a Compose environment file. Replace both example IDs and the blank token values.

```dotenv
SHOPIFY_STORES_JSON='{"11111111-1111-4111-8111-111111111111":{"domain":"store-one.myshopify.com","token":"","cart":true},"22222222-2222-4222-8222-222222222222":{"domain":"store-two.myshopify.com","token":"","cart":false}}'
```

Each entry accepts `domain`, `token`, `version`, `cart`, `orderToken`, `mailUrl` and `mailToken`. The version defaults to `2026-07`. Cart support needs the JSON boolean `true`. A nonempty map disables the installation-wide credentials, including their fallback for missing workspaces. Invalid or absent entries leave the affected workspace disconnected.

Recreate the app after changing credentials or capabilities with `docker compose up -d --wait`. A new binding requires a fresh Test and publication. Keep the old credentials available for rollback until cutover. Do not serve an old version against a different merchant.

## 2. Check the catalog privately

1. As workspace owner, enable **Shopify** in **Connections**. Save the draft and create a private Test.
2. Ask “Do you have a navy jacket in medium?” using a real title and option from your development store. For an explicit product search, try `/product navy jacket`. The product search uses short search terms and excludes common personal and order-related input.
3. In a fresh Test, choose **Browse store**. Search by name, inspect the price and stock, and follow a policy link. If the cart is enabled, choose **Review addition**. Test stops at review. It cannot create a cart, issue a checkout link, send a code or read an order.
4. Review the privacy notice and allowed sites in Share. Publish to an approved test origin. On an existing proxy, check that `/shop.js` and the `shop` action under the Live URL are available to visitors. See the [proxy example](../deploy/Caddyfile.example).

Search checks up to eight products with the first forty variants each and up to two additional pages of eighty variants. It returns at most four matches. Product detail shows up to 100 variants. A missing result does not prove that stock ran out. Policy links come from this store’s [published Shopify policies](https://shopify.dev/docs/api/storefront/2026-07/objects/Shop).

## 3. Enable carts and checkout

Grant `unauthenticated_read_checkouts` and `unauthenticated_write_checkouts`, then set `SHOPIFY_CART_ENABLED=1` or `cart` to `true` in the relevant store entry. Check [Shopify’s cart guide](https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/cart/manage). Configure the trusted proxy described in [cloud setup](cloud.md) so the app can pass the buyer IP on Storefront requests.

- After accepting the notice, choose **Shop**, search, pick a variant and review the quantity. **Confirm change** sends a Live mutation. Change or remove an item from **View cart**. The app supports up to 50 lines and 99 units per variant.
- A review expires after five minutes. Uno checks the visitor session, active version, connection, cart and current variant again before a change. If stock, price or another line changes, refresh the cart and review again. A retry of a completed request reads the current cart without repeating the write.
- If a connection drops, use **View cart** to check the result before starting a new action. An unconfirmed first cart may exist at Shopify without a reference in Uno. Avoid assuming that the merchant ignored the request.
- Choose **Review checkout**, then **Get checkout link**. Check the items and estimated total. Follow **Continue to merchant checkout** to complete the purchase. A link confirms neither payment nor an order. Shipping, discounts, taxes and final prices are determined at checkout.
- Cart references are encrypted and scoped to the visitor, origin, assistant and current activation. They expire after 24 hours of inactivity and are removed locally on withdrawal. A new activation starts a different session. Withdrawal cannot delete a merchant-side cart or cancel an order. Operation records retain status and duplicate-detection data for 30 days.

## 4. Optional delivery verification

Keep this feature off until the merchant has authorized read-only order access and a secure email relay. Review [Shopify order access](https://shopify.dev/docs/api/admin-graphql/2026-07/objects/Order) and [protected customer data requirements](https://shopify.dev/docs/apps/launch/protected-customer-data). The app needs access to the order name, email and fulfillment data. The default order access window can limit older lookups.

Use a dedicated Admin API token with `read_orders` and the necessary customer data permissions. Supply `SHOPIFY_ORDER_READ_TOKEN`, `SHOPIFY_ORDER_MAIL_URL` and `SHOPIFY_ORDER_MAIL_TOKEN`, or the matching per-store keys. Keep the Storefront, Admin and relay credentials distinct. Use a fixed HTTPS relay URL without credentials, query parameters, fragment or redirects.

The operator’s relay must accept one authenticated JSON POST with an `Authorization: Bearer` header containing the relay token. For example, a fictional delivery request looks like this.

```json
{"to":"guest@example.org","code":"123456","store":"your-store.myshopify.com","expiresInSeconds":600}
```

The relay sends only the verification email, then returns HTTP 200 and `{"accepted":true}` when it has accepted delivery. Protect the relay with its own rate limits, keep codes and recipients out of logs and use your merchant’s sender identity. Uno does not provision an email service.

In the Live chat choose **Shop → Track an order**. Enter the order number and order email in that form. Uno returns the same acknowledgement for a match or a mismatch. Only an exact match can trigger email. The six-digit code belongs to this visitor session, expires in ten minutes and permits five attempts. Uno checks the order’s email again before showing delivery and tracking details. The code is consumed on success. No full order history, customer address, order changes, refunds or payment data are exposed.

Test with an authorized development-store order and an address you control. Check a wrong email, a different visitor, an expired code and a revoked connection before inviting customers. Use the dedicated form for order details. Ordinary chat text follows the assistant’s provider and retention settings.

## Offline checks

[Set up the disposable database harness](../CONTRIBUTING.md) and run `UNO_TEST_SUITE=shop.browser.mjs node tests/check-stack.mjs`. This uses an in-process Storefront, Admin and email fixture. No real checkout, order or email is created.
