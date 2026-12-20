/** 滚动条只承担地图范围内的位移，剩余部分作为相对定位偏移。 */
export function panAxis(position: number, content: number, viewport: number) {
  const scroll = Math.min(Math.max(0, content - viewport), Math.max(0, -position));
  return { scroll, offset: position + scroll };
}
