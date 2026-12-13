// Small inline icons for compact controls. Decorative: the control carries the accessible name.
type IconProps = { size?: number }
const base = (size: number) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: false,
})

export function BellIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
}
export function SunIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>
}
export function MoonIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>
}
export function UserIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
}
export function SearchIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
}
export function LogoutIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
}
export function ListSearchIcon({ size = 16 }: IconProps) {
  return <svg {...base(size)}><path d="M3 6h18M3 12h9M3 18h7" /><circle cx="17" cy="15" r="3" /><path d="m21 19-1.8-1.8" /></svg>
}
