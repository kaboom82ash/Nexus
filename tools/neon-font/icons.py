"""Which Lucide line icon stands in for which emoji. Anything not listed falls
back to the Noto Emoji outline. `name:colour` keeps a colour that means something
(red for urgent, green for done...); the rest get the logo's cyan-to-pink."""

ICONS = """
☀ sun:amber|🌅 sunrise:amber|🌙 moon|⚡ zap|☁ cloud|🔥 flame:orange|💧 droplet:blue|🌱 sprout:green|🌳 tree-deciduous:green|🌻 flower-2:amber|🪴 leaf:green
🏠 house|🏡 house-plus|⌂ house|🏢 building-2|🏛 landmark|🏦 landmark|🏭 factory|🏗 construction|🚧 construction:amber|🏥 hospital:red|⛪ church|🏖 tree-palm|🏙 building
📋 clipboard-list|📝 notebook-pen|📄 file-text|📑 files|🧾 receipt-text|📓 notebook|📕 book:red|📖 book-open|📚 library-big|📜 scroll-text|🗒 sticky-note|📰 newspaper|🔖 bookmark
📁 folder|📂 folder-open|🗂 folder-kanban|📥 inbox|📤 upload|📦 package|🧳 luggage|🎒 backpack|💼 briefcase|💾 save|🗜 file-archive|📎 paperclip|📌 pin|🔗 link|⛓ link-2|🧵 spool
📅 calendar|📆 calendar-days|🗓 calendar-range|⏰ alarm-clock|⏱ timer|🕘 history|⏳ hourglass|⌛ hourglass|⏭ skip-forward|⏮ skip-back|⏸ pause|▶ play
✉ mail|📧 mail|📨 mail-open|💬 message-circle|🗣 speech|📞 phone|📱 smartphone|📣 megaphone|📢 megaphone|🔔 bell|🔊 volume-2|📴 wifi-off|🎙 mic|🎤 mic-vocal
👤 user|👥 users|🧒 baby|👶 baby|👧 baby|🤝 handshake|✋ hand|🙋 hand|👍 thumbs-up|👎 thumbs-down|👁 eye|👀 eye|🧠 brain|🤖 bot|💪 biceps-flexed|🙈 eye-off
🔁 repeat|🔄 refresh-cw|⬇ download|⬆ upload|⬅ arrow-left|➡ arrow-right|⎋ log-out|➕ plus|＋ plus|☰ menu|▤ chart-gantt|▦ layout-grid
✨ sparkles|🪄 wand-sparkles|⭐ star:amber|🌟 star:amber|★ star:amber|🎯 target|🏁 flag|🚩 flag:red|⚑ flag|🏆 trophy:amber|🥇 medal:amber|🎉 party-popper|🎆 sparkle|🎁 gift|🎡 ferris-wheel
🆕 badge-plus|🆗 circle-check-big:green|✅ circle-check:green|✔ check:green|☑ square-check:green|☐ square|❌ circle-x:red|⛔ octagon-x:red|🚫 ban:red|⚠ triangle-alert:amber|❗ circle-alert:red|❓ circle-question-mark
⚙ settings|🛠 wrench|🔧 wrench|🔨 hammer|🩺 stethoscope|🔑 key-round|🔐 lock-keyhole|🔒 lock|🛡 shield-check|🧩 puzzle|🧭 compass|📐 ruler|🧱 brick-wall|🔌 plug
🔎 search|🔍 search|🏷 tag|✏ pencil|✎ pencil|✍ pen-line|🖊 pen|🎨 palette|🧮 calculator|⌨ keyboard|🖨 printer|💻 laptop|🖥 monitor|🌐 globe|🕸 network|🗺 map
📊 chart-column|📈 trending-up:green|📉 trending-down:red|💹 chart-line|📽 projector|🎞 film|🎬 clapperboard|🎥 video|📷 camera|🖼 image|🎵 music|🎸 guitar|🎮 gamepad-2
💰 hand-coins:green|💵 banknote:green|💳 credit-card|🪙 coins:amber|💸 banknote-arrow-up:green|🛒 shopping-cart|🛍 shopping-bag|⚖ scale|💡 lightbulb:amber|🚀 rocket|🧪 flask-conical|🔬 microscope
🚗 car|🚚 truck|⛽ fuel|✈ plane|🚴 bike|🏋 dumbbell|🛋 sofa|🛏 bed-double|🧹 brush-cleaning|🧺 shopping-basket|🍳 cooking-pot|🛁 bath|🍎 apple:red|🥗 salad:green|☕ coffee|💊 pill
🐶 dog|🐱 cat|❤ heart:red|💤 moon-star|😴 bed|🎓 graduation-cap|☺ smile|😊 smile|⚽ volleyball|🏀 volleyball:orange
"""

# Status dots and squares: filled, each in its own colour.
DOTS = dict(zip('🔴🟠🟡🟢🔵🟣⚪', 'red orange amber green blue purple white'.split()))
SQUARES = dict(zip('🟥🟧🟨🟩🟦🟪⬜', 'red orange amber green blue purple white'.split()))
