# Barfi — برفی

A tiny Persian RTL shareable prank/invitation website. Generate a personalized link with a friend's name, then share it via Telegram, WhatsApp, or the native share sheet.

## Features
- Personalized links using URL query parameters (`?to=...` and optional `&from=...`)
- One-click copy, Telegram, WhatsApp, and native share
- Animated personalized recipient reveal with the signature “برفی‌ات کردم!”
- Confetti celebration after accepting the invitation
- Party selection: Restaurant Zaefat, home-delivered pizza, Cafeteria, Golden, home party, or a surprise option
- Share the selected party plan with the inviter using the device share sheet, or copy the message
- Responsive RTL layout, cinematic branded intro, animated aurora background, snowfall, and reduced-motion support
- Blurry-in headline reveal with an animated ice-gradient
- Embedded YouTube video configured for muted autoplay with an on-page sound toggle
- Google Sans typography for the SJDplus Developments credit
- Professional inline SVG iconography
- Four ordered YouTube suggestions embedded below the recipient's Barfi message, with a compact mobile selector
- Click-to-enter intro featuring the animated snow globe
- Dedicated creator view at `/?create=1`
- Random party donation prompt with Instagram coordination via `@seejaai`
- No backend, database, account, or tracking required

## Deploy
This is a static site. Serve the repository root as the Pages output directory; no build command is needed.

## Note
The acceptance interaction is playful and local to the recipient's browser. It does not send a notification to the sender or create a real booking.
