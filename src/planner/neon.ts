/**
 * Neon icons on or off. On, emoji are drawn as line icons by the font in
 * src/neon-icons.css and rings glow; off, they are plain emoji.
 */
export function setNeon(on: boolean) {
  document.documentElement.classList.toggle('neon', on)
  document.documentElement.classList.toggle('plain-icons', !on)
}
