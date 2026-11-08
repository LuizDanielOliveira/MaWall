import type { ReactNode } from "react";
import "../../features/shell/shell-icon-motion.css";

/*
 * Shapes adapted from lucide-react 1.45.0, ISC License.
 * Copyright (c) 2026 Lucide Icons and Contributors.
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * Feather-derived shapes: Copyright (c) 2013-present Cole Bemis, MIT License.
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// Named parts keep the motion independent of SVG node order and business state.
const shapes = {
  overview: (
    <>
      <rect
        data-part="tile"
        data-step="0"
        x="3"
        y="3"
        width="7"
        height="9"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="1"
        x="14"
        y="3"
        width="7"
        height="5"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="2"
        x="14"
        y="12"
        width="7"
        height="9"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="3"
        x="3"
        y="16"
        width="7"
        height="5"
        rx="1"
      />
    </>
  ),
  floor: (
    <>
      <path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z" />
      <path data-part="fold" data-step="0" d="M9 3.236v15" />
      <path data-part="fold" data-step="1" d="M15 5.764v15" />
    </>
  ),
  kitchen: (
    <>
      <path
        data-part="crown"
        d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z"
      />
      <path data-part="brim" d="M6 17h12" />
    </>
  ),
  bar: (
    <>
      <g data-part="bowl">
        <path d="M7 10h10" />
        <path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z" />
      </g>
      <path data-part="stem" d="M12 15v7M8 22h8" />
    </>
  ),
  alerts: (
    <>
      <path data-part="beacon" d="M7 18v-6a5 5 0 1 1 10 0v6M12 12v6" />
      <path d="M5 21a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2z" />
      <path
        data-part="rays"
        d="M21 12h1M18.5 4.5 18 5M2 12h1M12 2v1m-7.071 1.929.707.707"
      />
    </>
  ),
  delivery: (
    <>
      <g data-part="frame">
        <circle cx="15" cy="5" r="1" />
        <path d="M12 17.5V14l-3-3 4-3 2 3h2" />
      </g>
      <circle data-part="wheel-front" cx="18.5" cy="17.5" r="3.5" />
      <circle data-part="wheel-back" cx="5.5" cy="17.5" r="3.5" />
      <path data-part="spokes-front" d="M18.5 15.5v4m-2-2h4" strokeWidth="1" />
      <path data-part="spokes-back" d="M5.5 15.5v4m-2-2h4" strokeWidth="1" />
    </>
  ),
  // Tela de Tudo: o quadro com as colunas da operacao (lucide square-kanban).
  tudo: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path data-part="column" d="M8 7v7M12 7v4M16 7v9" />
    </>
  ),
  tables: (
    <>
      <rect data-part="top" x="3" y="3" width="18" height="18" rx="2" />
      <path data-part="legs" d="M3 9h18M9 3v18" />
    </>
  ),
  sell: (
    <>
      <g data-part="bag">
        <path d="M3.103 6.034h17.794" />
        <path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z" />
      </g>
      <path data-part="handle" d="M16 10a4 4 0 0 1-8 0" />
    </>
  ),
  orders: (
    <>
      <g data-part="board">
        <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      </g>
      <path data-part="line" data-step="0" d="M8 11h.01M12 11h4" />
      <path data-part="line" data-step="1" d="M8 16h.01M12 16h4" />
    </>
  ),
  billing: (
    <>
      <rect data-part="card" x="2" y="5" width="20" height="14" rx="2" />
      <path data-part="stripe" d="M2 10h20M6 14h2" />
    </>
  ),
  marketing: (
    <>
      <path data-part="speaker" d="M3 10v4h4l12 5V5L7 10H3ZM7 14l2 7h4l-2-5" />
      <path data-part="sound" d="M22 9v6" />
    </>
  ),
  customers: (
    <>
      <g data-part="person-primary">
        <circle cx="9" cy="7" r="4" />
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      </g>
      <path
        data-part="person-secondary"
        d="M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87"
      />
    </>
  ),
  reservations: (
    <>
      <g data-part="calendar">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M8 2v3M16 2v3M3 9h18" />
      </g>
      <path
        data-part="date"
        d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"
      />
    </>
  ),
  cash: (
    <>
      <path
        data-part="roof"
        d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z"
      />
      <path data-part="column" data-step="0" d="M6 18v-7" />
      <path data-part="column" data-step="1" d="M10 18v-7" />
      <path data-part="column" data-step="2" d="M14 18v-7" />
      <path data-part="column" data-step="3" d="M18 18v-7" />
      <path data-part="base" d="M3 22h18" />
    </>
  ),
  menu: (
    <>
      <g data-part="cover">
        <path d="M12 5v16" />
        <path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" />
      </g>
      <path data-part="page" d="M16 13h2M16 9h2M6 13h2M6 9h2" />
    </>
  ),
  inventory: (
    <>
      <path
        data-part="box"
        d="M12 22v-9M20 13v3.87a2.06 2.06 0 0 1-1.11 1.83l-6 3.08a1.93 1.93 0 0 1-1.78 0l-6-3.08A2.06 2.06 0 0 1 4 16.87V13"
      />
      <path
        data-part="flap-left"
        d="M15.17 2.21a1.67 1.67 0 0 1 1.63 0L21 4.57a1.93 1.93 0 0 1 0 3.36L8.82 14.79a1.655 1.655 0 0 1-1.64 0L3 12.43a1.93 1.93 0 0 1 0-3.36z"
      />
      <path
        data-part="flap-right"
        d="M21 12.43a1.93 1.93 0 0 0 0-3.36L8.83 2.2a1.64 1.64 0 0 0-1.63 0L3 4.57a1.93 1.93 0 0 0 0 3.36l12.18 6.86a1.636 1.636 0 0 0 1.63 0z"
      />
    </>
  ),
  reports: (
    <>
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path data-part="bar" data-step="0" d="M8 17v-3" />
      <path data-part="bar" data-step="1" d="M13 17V5" />
      <path data-part="bar" data-step="2" d="M18 17V9" />
    </>
  ),
  integrations: (
    <>
      <path
        data-part="plug"
        d="M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4ZM2 22l3-3M7.5 13.5 10 11M10.5 16.5 13 14"
      />
      <path data-part="spark" d="m18 3-4 4h6l-4 4" />
    </>
  ),
  onboarding: (
    <>
      <path data-part="list" d="M13 5h8M13 12h8M13 19h8" />
      <path data-part="check" d="m3 17 2 2 4-4M3 7l2 2 4-4" />
    </>
  ),
  settings: (
    <>
      <path
        data-part="gear"
        d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"
      />
      <circle data-part="hub" cx="12" cy="12" r="3" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path data-part="question" d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path data-part="dot" d="M12 17h.01" />
    </>
  ),
  search: (
    <>
      <path data-part="handle" d="m21 21-4.34-4.34" />
      <circle data-part="lens" cx="11" cy="11" r="8" />
    </>
  ),
  panel: (
    <>
      <rect data-part="frame" x="3" y="3" width="18" height="18" rx="2" />
      <path data-part="panel" d="M9 3v18" />
    </>
  ),
  modules: (
    <>
      <rect
        data-part="tile"
        data-step="0"
        x="3"
        y="3"
        width="7"
        height="7"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="1"
        x="14"
        y="3"
        width="7"
        height="7"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="2"
        x="14"
        y="14"
        width="7"
        height="7"
        rx="1"
      />
      <rect
        data-part="tile"
        data-step="3"
        x="3"
        y="14"
        width="7"
        height="7"
        rx="1"
      />
    </>
  ),
  pin: (
    <>
      <path data-part="stem" d="M12 17v5" />
      <path
        data-part="head"
        d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
      />
    </>
  ),
  "pin-off": (
    <>
      <path data-part="stem" d="M12 17v5" />
      <path
        data-part="head"
        d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"
      />
      <path data-part="slash" d="m2 2 20 20" />
    </>
  ),
  close: <path data-part="cross" d="M18 6 6 18M6 6l12 12" />,
} satisfies Record<string, ReactNode>;

export function ShellMotionIcon({
  name,
  size = 18,
}: {
  name: keyof typeof shapes;
  size?: number;
}) {
  return (
    <svg
      className="ros-motion-icon"
      data-icon={name === "pin-off" ? "pin" : name}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
