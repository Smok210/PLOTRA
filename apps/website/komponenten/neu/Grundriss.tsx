/* Regelgeschoss mit möblierten Wohnungen, eingefärbt nach Zimmerzahl (Präsentationsmappe der Startseite). */
type Unit = { x: number; y: number; w: number; h: number; t: 1 | 2 | 3 | 4; top: boolean };
const UNITS: Unit[] = [
  { x: 0, y: 0, w: 100, h: 130, t: 1, top: true },
  { x: 100, y: 0, w: 180, h: 130, t: 3, top: true },
  { x: 340, y: 0, w: 140, h: 130, t: 2, top: true },
  { x: 480, y: 0, w: 140, h: 130, t: 2, top: true },
  { x: 0, y: 170, w: 180, h: 130, t: 3, top: false },
  { x: 180, y: 170, w: 100, h: 130, t: 2, top: false },
  { x: 340, y: 170, w: 280, h: 130, t: 4, top: false },
];
export function FloorPlan({
  className = "",
  highlight,
}: {
  className?: string;
  highlight?: number | undefined;
}) {
  return (
    <svg
      viewBox="-20 -20 660 340"
      className={className}
      role="img"
      aria-label="Regelgeschoss mit möblierten Wohnungen, eingefärbt nach Zimmerzahl"
    >
      {UNITS.map((u, i) => {
        const fill = `var(--t${u.t})`;
        const rooms = u.t;
        const rw = u.w / Math.max(1, rooms);
        const door = u.top ? u.y + u.h : u.y;
        return (
          <g
            key={i}
            style={{
              opacity: highlight && highlight !== u.t ? 0.35 : 1,
              transition: "opacity .25s",
            }}
          >
            <rect x={u.x} y={u.y} width={u.w} height={u.h} fill={fill} />
            {Array.from({ length: rooms - 1 }).map((_, r) => (
              <line
                key={r}
                x1={u.x + rw * (r + 1)}
                y1={u.top ? u.y : u.y + 50}
                x2={u.x + rw * (r + 1)}
                y2={u.top ? u.y + 80 : u.y + u.h}
                stroke="var(--ink)"
                strokeWidth={2.4}
              />
            ))}
            {Array.from({ length: rooms - 1 }).map((_, r) => (
              <line
                key={`c${r}`}
                x1={u.x + rw * (r + 1)}
                y1={u.top ? u.y + 1.2 : u.y + 51.2}
                x2={u.x + rw * (r + 1)}
                y2={u.top ? u.y + 78.8 : u.y + u.h - 1.2}
                stroke="var(--white)"
                strokeWidth={1}
              />
            ))}
            {/* bath */}
            <rect
              x={u.x + 8}
              y={u.top ? u.y + u.h - 46 : u.y + 8}
              width={34}
              height={38}
              fill="none"
              stroke="#a8a8a8"
              strokeWidth={0.8}
            />
            {/* bed */}
            <rect
              x={u.x + u.w - 48}
              y={u.top ? u.y + 10 : u.y + u.h - 58}
              width={36}
              height={48}
              rx={2}
              fill="none"
              stroke="#a8a8a8"
              strokeWidth={0.8}
            />
            <line
              x1={u.x + u.w - 48}
              y1={u.top ? u.y + 22 : u.y + u.h - 46}
              x2={u.x + u.w - 12}
              y2={u.top ? u.y + 22 : u.y + u.h - 46}
              stroke="#a8a8a8"
              strokeWidth={0.6}
            />
            {/* sofa + table */}
            <rect
              x={u.x + 50}
              y={u.top ? u.y + 12 : u.y + u.h - 26}
              width={44}
              height={14}
              rx={3}
              fill="none"
              stroke="#a8a8a8"
              strokeWidth={0.8}
            />
            <circle
              cx={u.x + 72}
              cy={u.top ? u.y + 52 : u.y + u.h - 62}
              r={10}
              fill="none"
              stroke="#a8a8a8"
              strokeWidth={0.8}
            />
            {/* door swing */}
            <path
              d={
                u.top
                  ? `M${u.x + 56} ${door} a22 22 0 0 0 22 -22 L${u.x + 56} ${door - 22}`
                  : `M${u.x + 56} ${door} a22 22 0 0 1 22 22 L${u.x + 56} ${door + 22}`
              }
              fill="none"
              stroke="#a8a8a8"
              strokeWidth={0.8}
            />
            <rect
              x={u.x}
              y={u.y}
              width={u.w}
              height={u.h}
              fill="none"
              stroke="var(--ink)"
              strokeWidth={4}
            />
            <rect
              x={u.x}
              y={u.y}
              width={u.w}
              height={u.h}
              fill="none"
              stroke="var(--white)"
              strokeWidth={2.4}
            />
            {/* windows */}
            <line
              x1={u.x + u.w * 0.3}
              y1={u.top ? u.y : u.y + u.h}
              x2={u.x + u.w * 0.7}
              y2={u.top ? u.y : u.y + u.h}
              stroke="var(--white)"
              strokeWidth={2}
            />
          </g>
        );
      })}
      {/* stair core + corridor */}
      <rect
        x={280}
        y={0}
        width={60}
        height={300}
        fill="var(--white)"
        stroke="var(--ink)"
        strokeWidth={4}
      />
      <rect
        x={280}
        y={0}
        width={60}
        height={300}
        fill="none"
        stroke="var(--white)"
        strokeWidth={2.4}
      />
      {Array.from({ length: 9 }).map((_, i) => (
        <line
          key={i}
          x1={286}
          x2={334}
          y1={20 + i * 10}
          y2={20 + i * 10}
          stroke="#a8a8a8"
          strokeWidth={0.8}
        />
      ))}
      <rect x={0} y={130} width={620} height={40} fill="none" stroke="#a8a8a8" strokeWidth={0.8} />
      <rect
        x={-6}
        y={-6}
        width={632}
        height={312}
        fill="none"
        stroke="var(--ink)"
        strokeWidth={1}
        strokeOpacity={0.4}
      />
    </svg>
  );
}

