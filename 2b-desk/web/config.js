/* Desk — settings for the dashboard page (the store's name and colours).

   When the dashboard is served by the desk server itself (the normal
   setup), leave apiUrl empty.

   Only if you host these files somewhere else (Vercel, Cloudflare Pages),
   put the address of the desk server here, for example
   "https://desk-api.example.com", and add this site's address to the
   server's CORS_ORIGINS setting. */
window.DESK_CONFIG = {
  apiUrl: "",
  brandName: "Kaza Desk",
  // The short word in the coloured logo box (a few letters).
  brandMark: "KAZA",
  // Any #rrggbb colour. Empty keeps the default indigo.
  brandColor: "",
  // Shown small on the sign-in page.
  poweredBy: "Built by Everwake"
};
