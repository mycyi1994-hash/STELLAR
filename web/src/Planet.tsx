import { memo } from "react";

// Seven satellites on tilted orbits. Fixed positions keep the illustration stable between renders.
export default memo(function Planet() {
  return (
    <svg viewBox="0 0 400 204" className="planet" aria-hidden="true">
      <defs>
        <radialGradient id="sun" cx=".27" cy=".19" r=".85">
          <stop stopColor="#fffce8" />
          <stop offset=".29" stopColor="#ffe257" />
          <stop offset=".65" stopColor="#f7ac0f" />
          <stop offset=".89" stopColor="#77440d" />
          <stop offset="1" stopColor="#2c1c0f" />
        </radialGradient>
        <radialGradient id="glow">
          <stop stopColor="#ffca28" stopOpacity=".36" />
          <stop offset="1" stopColor="#ffb521" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="moon" cx=".3" cy=".3" r=".8">
          <stop stopColor="white" />
          <stop offset=".6" stopColor="#bbc4da" />
          <stop offset="1" stopColor="#464b5a" />
        </radialGradient>
        <pattern id="dotField" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <circle cx="1" cy="1" r=".65" fill="#5c3700" />
        </pattern>
      </defs>
      <ellipse cx="200" cy="102" rx="195" ry="114" fill="url(#glow)" />
      {Array.from({ length: 120 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 67) % 397}
          cy={(i * i * 13) % 199}
          r={i % 7 === 0 ? 1 : 0.55}
          fill="#fff"
          opacity={((i % 5) + 1) / 8}
        />
      ))}
      <g transform="translate(200 103) rotate(-19)">
        {[95, 130, 170, 212].map((r, i) => (
          <ellipse
            rx={r}
            ry={r * 0.35}
            key={r}
            stroke="#ffeaa2"
            opacity={[0.3, 0.75, 0.38, 0.15][i]}
            strokeWidth=".9"
            fill="none"
          />
        ))}
        <circle r="60" fill="url(#sun)" stroke="#ffdf68" strokeWidth=".8" />
        <circle r="60" fill="url(#dotField)" opacity=".29" />
        {[95, 130, 170].map((r, i) => (
          <path
            d={`M${-r},0a${r},${r * 0.35} 0 0 0 ${2 * r},0`}
            key={r}
            stroke="#fff1b7"
            opacity={[0.56, 1, 0.55][i]}
            strokeWidth={i === 1 ? 1.85 : 1}
            fill="none"
          />
        ))}
        {[
          [95, 0.55, 6],
          [95, 2.7, 4],
          [130, -0.7, 9],
          [130, 1.86, 5],
          [170, 3.44, 8],
          [170, 0.2, 4],
          [212, 2.5, 6],
        ].map(([r, a, d], i) => (
          <circle
            key={i}
            cx={r * Math.cos(a)}
            cy={r * 0.35 * Math.sin(a)}
            r={d}
            fill={i % 3 === 0 ? "url(#sun)" : "url(#moon)"}
          />
        ))}
      </g>
    </svg>
  );
});
