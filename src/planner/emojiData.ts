/**
 * A curated emoji set for the picker: grouped, with a few search words each.
 * Kept small and offline (no download); the system emoji keyboard
 * (Win + . / Ctrl + Cmd + Space / the iPad 🌐 key) still offers everything.
 */
export interface EmojiGroup {
  key: string
  icon: string
  label: string
  items: [string, string][]
}

export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    key: 'work',
    icon: '💼',
    label: 'Work',
    items: [
      ['💼', 'work briefcase job business'], ['📁', 'folder files'], ['📂', 'open folder'], ['🗂', 'dividers index cards'],
      ['📋', 'clipboard list'], ['📝', 'memo note write'], ['✏️', 'pencil edit'], ['🖊', 'pen'], ['📌', 'pin pushpin'],
      ['📎', 'paperclip attach'], ['📊', 'chart bar stats report'], ['📈', 'chart up growth increase'], ['📉', 'chart down decrease'],
      ['🗓', 'calendar schedule'], ['📅', 'date calendar'], ['⏰', 'alarm clock time'], ['⏱', 'stopwatch timer'], ['⌛', 'hourglass wait'],
      ['📞', 'phone call'], ['📧', 'email mail'], ['✉️', 'envelope letter'], ['📨', 'incoming mail'], ['💬', 'chat message speech'],
      ['🗣', 'speaking talk meeting'], ['🤝', 'handshake deal partner'], ['🎯', 'target goal aim focus'], ['🏁', 'finish flag done'],
      ['🚀', 'rocket launch ship fast'], ['💡', 'idea bulb light'], ['🔍', 'search find research'], ['🧭', 'compass direction strategy'],
      ['🧩', 'puzzle piece integration'], ['🛠', 'tools build fix'], ['⚙️', 'gear settings ops'], ['🔧', 'wrench fix repair'],
      ['🔨', 'hammer build'], ['🧪', 'test lab experiment'], ['🔬', 'microscope research science'], ['💻', 'laptop computer code'],
      ['🖥', 'desktop computer'], ['📱', 'phone mobile app'], ['⌨️', 'keyboard type'], ['🖨', 'printer print'], ['💾', 'save disk'],
      ['☁️', 'cloud'], ['🔒', 'lock secure private'], ['🔑', 'key access'], ['🛡', 'shield security protect'], ['⚖️', 'law legal scales balance'],
      ['🏛', 'government bank institution'], ['🏢', 'office building company'], ['🏭', 'factory manufacturing'], ['🏗', 'construction build'],
      ['📦', 'package box product ship'], ['🚚', 'truck delivery logistics'], ['🛒', 'cart shopping ecommerce'], ['🏷', 'tag label price'],
      ['📣', 'megaphone marketing announce'], ['📢', 'loudspeaker announce'], ['📰', 'newspaper news press'], ['🎤', 'microphone podcast talk'],
      ['🎥', 'camera video film'], ['📷', 'camera photo'], ['🎨', 'art design paint'], ['✍️', 'writing content'], ['📚', 'books learn study'],
      ['🎓', 'graduate education school'], ['🧠', 'brain think ai'], ['🤖', 'robot ai bot automation'], ['🌐', 'globe web internet'],
    ],
  },
  {
    key: 'money',
    icon: '💰',
    label: 'Money & home',
    items: [
      ['💰', 'money bag finance'], ['💵', 'dollar cash'], ['💳', 'card credit payment'], ['🧾', 'receipt invoice bill tax'],
      ['🏦', 'bank'], ['💹', 'stocks market invest'], ['🪙', 'coin'], ['💸', 'money spend expense'], ['📑', 'documents tabs'],
      ['🏠', 'home house'], ['🏡', 'house garden'], ['🛋', 'couch living'], ['🛏', 'bed sleep'], ['🧹', 'broom clean chores'],
      ['🧺', 'laundry basket'], ['🍳', 'cooking kitchen'], ['🛁', 'bath'], ['🪴', 'plant garden'], ['🔌', 'plug utilities power'],
      ['🚗', 'car drive'], ['⛽', 'fuel gas'], ['✈️', 'plane travel flight'], ['🧳', 'luggage travel trip'], ['🗺', 'map travel plan'],
      ['🏖', 'beach vacation holiday'], ['🎁', 'gift present'], ['🛍', 'shopping bags'], ['🐶', 'dog pet'], ['🐱', 'cat pet'],
    ],
  },
  {
    key: 'life',
    icon: '❤️',
    label: 'Life & health',
    items: [
      ['❤️', 'heart love'], ['👨‍👩‍👧', 'family'], ['👶', 'baby child'], ['🧒', 'kid child'], ['👥', 'people team group'],
      ['🙋', 'person raise hand'], ['💪', 'strong fitness gym'], ['🏃', 'run exercise'], ['🧘', 'yoga meditate calm'],
      ['🚴', 'bike cycle'], ['🏊', 'swim'], ['⚽', 'soccer sport'], ['🏀', 'basketball'], ['🎾', 'tennis'], ['🏋️', 'weights lift'],
      ['🍎', 'apple food healthy'], ['🥗', 'salad food diet'], ['💧', 'water drink hydrate'], ['☕', 'coffee break'], ['💊', 'pill medicine health'],
      ['🩺', 'doctor medical'], ['🦷', 'tooth dentist'], ['😴', 'sleep rest'], ['🙏', 'pray thanks gratitude'], ['⛪', 'church faith'],
      ['🎵', 'music'], ['🎸', 'guitar music'], ['🎮', 'game play'], ['🎬', 'movie film'], ['📖', 'book read'],
      ['🌱', 'seedling grow new'], ['🌳', 'tree nature'], ['🌻', 'sunflower'], ['🌙', 'moon night'], ['☀️', 'sun day morning'],
    ],
  },
  {
    key: 'status',
    icon: '✅',
    label: 'Status',
    items: [
      ['✅', 'done check complete'], ['☑️', 'check box'], ['✔️', 'tick'], ['❌', 'no cross cancel'], ['⛔', 'blocked stop'],
      ['🚫', 'forbidden no'], ['⚠️', 'warning caution risk'], ['❗', 'important exclamation'], ['❓', 'question'], ['🔴', 'red urgent high'],
      ['🟠', 'orange'], ['🟡', 'yellow medium'], ['🟢', 'green ok good'], ['🔵', 'blue'], ['🟣', 'purple'], ['⚪', 'white low'],
      ['⭐', 'star favourite'], ['🌟', 'glowing star'], ['✨', 'sparkles new magic'], ['🔥', 'fire hot urgent'], ['⚡', 'lightning quick energy'],
      ['🎉', 'party celebrate'], ['🏆', 'trophy win award'], ['🥇', 'gold first medal'], ['👍', 'thumbs up yes'], ['👎', 'thumbs down'],
      ['👀', 'eyes review look'], ['⏳', 'waiting pending'], ['🔄', 'repeat sync refresh'], ['🔁', 'repeat routine loop'], ['➡️', 'next arrow'],
      ['⬆️', 'up'], ['⬇️', 'down'], ['🆕', 'new'], ['🆗', 'ok'], ['💯', 'hundred perfect'], ['🚧', 'construction wip in progress'],
    ],
  },
  {
    key: 'faces',
    icon: '😀',
    label: 'Faces',
    items: [
      ['😀', 'grin happy smile'], ['😃', 'smile'], ['😄', 'laugh'], ['😁', 'beam'], ['😅', 'sweat relief'], ['😂', 'joy tears laugh'],
      ['🙂', 'slight smile'], ['😉', 'wink'], ['😊', 'blush happy'], ['😍', 'love eyes'], ['🤩', 'star struck'], ['😎', 'cool sunglasses'],
      ['🤔', 'thinking hmm'], ['🤨', 'raised eyebrow'], ['😐', 'neutral'], ['😑', 'expressionless'], ['🙄', 'eye roll'], ['😬', 'grimace'],
      ['😮', 'surprised'], ['😲', 'astonished'], ['😢', 'sad cry'], ['😭', 'sob'], ['😤', 'frustrated'], ['😠', 'angry'],
      ['😱', 'scream'], ['🥳', 'party'], ['😇', 'angel'], ['🤓', 'nerd'], ['🥱', 'yawn tired'], ['🤯', 'mind blown'],
      ['🫡', 'salute'], ['🤞', 'fingers crossed luck'], ['👏', 'clap'], ['🙌', 'raise hands'], ['👋', 'wave hi'], ['✌️', 'peace'],
    ],
  },
]

export const ALL_EMOJI: [string, string][] = EMOJI_GROUPS.flatMap((g) => g.items)
