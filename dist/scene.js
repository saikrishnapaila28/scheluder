// The floating pebbles/lights stay in the open water to the left of the koi on desktop
// and in their own band above the koi on narrow screens.
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
export const colors = [
  "#83ceff",
  "#ff9887",
  "#bfacff",
  "#ffbc8e",
  "#9edab8",
  "#ff9ac8",
  "#8bdcde",
  "#fdca78",
];

export function jewel(i, lit = false, customHue = "") {
  const style = [
    "round",
    "onion",
    "drop",
    "round",
    "diamond",
    "heart",
    "drop",
    "onion",
  ][i % 8];
  const hue = customHue || colors[i % 8];
  return `<span aria-hidden="true" class="jewel ${style} ${lit ? "on" : ""}" style="--hue:${hue}"><b></b><i></i><em>✦</em></span>`;
}

// Eight lush, painterly botanical flower heads inspired by the reference meadow
function flowerHeadSvg(i) {
  switch (i % 8) {
    case 0: // Golden sunflower (tall bright warm petals + deep cocoa center)
      return `<g class="flHead">
        ${Array.from(
          { length: 12 },
          (_, k) =>
            `<ellipse cx="32" cy="17.5" rx="3.1" ry="8.8" fill="${k % 2 ? "#ffd36b" : "#ffea9f"}" transform="rotate(${k * 30} 32 29)"/>`,
        ).join("")}
        <circle cx="32" cy="29" r="6.2" fill="#5e3a24"/>
        <circle cx="32" cy="29" r="3.4" fill="#9c6234"/>
        <circle cx="30.5" cy="27.5" r="1.2" fill="#ffd98a" opacity=".7"/>
      </g>`;
    case 1: // Periwinkle lilac daisy (soft glowing violet-blue petals + golden core)
      return `<g class="flHead">
        ${Array.from(
          { length: 8 },
          (_, k) =>
            `<ellipse cx="32" cy="18.5" rx="4.2" ry="9" fill="${k % 2 ? "#9eb2ff" : "#cfd9ff"}" transform="rotate(${k * 45} 32 29)"/>`,
        ).join("")}
        <circle cx="32" cy="29" r="5" fill="#4f4382"/>
        <circle cx="32" cy="29" r="2.6" fill="#ffe79e"/>
      </g>`;
    case 2: // Tall white-lilac lupine / foxglove spire
      return `<g class="flHead">
        <ellipse cx="27.5" cy="43" rx="5.2" ry="4.2" fill="#d8e3f5"/>
        <ellipse cx="36.5" cy="42" rx="5.2" ry="4.2" fill="#eef4ff"/>
        <ellipse cx="28" cy="35.5" rx="4.8" ry="4" fill="#eef4ff"/>
        <ellipse cx="36" cy="34.5" rx="4.8" ry="4" fill="#d8e3f5"/>
        <ellipse cx="28.8" cy="28" rx="4.2" ry="3.6" fill="#f7faff"/>
        <ellipse cx="35.2" cy="27.5" rx="4.2" ry="3.6" fill="#e1eafc"/>
        <ellipse cx="32" cy="20.5" rx="4" ry="5" fill="#ffffff"/>
        <ellipse cx="32" cy="14" rx="2.6" ry="3.6" fill="#e8d8ff"/>
      </g>`;
    case 3: // Glowing peach-cream tulip (signature warm tulip from video)
      return `<g class="flHead">
        <path d="M21 36 C18 23 23 14 29 17 C31 22 31 32 32 39 Z" fill="#f5a97f"/>
        <path d="M43 36 C46 23 41 14 35 17 C33 22 33 32 32 39 Z" fill="#f9be96"/>
        <path d="M24 36 C23 22 27.5 13 32 12 C36.5 13 41 22 40 36 Q32 42 24 36 Z" fill="#ffd9b3"/>
        <path d="M28 21 Q32 14 36 21 Q35 31 32 34 Q29 31 28 21 Z" fill="#fff7e8" opacity=".78"/>
      </g>`;
    case 4: // Pastel lilac-pink cosmos (delicate 8-petal open bloom)
      return `<g class="flHead">
        ${Array.from(
          { length: 8 },
          (_, k) =>
            `<ellipse cx="32" cy="18" rx="3.9" ry="9.2" fill="${k % 2 ? "#f6b8e3" : "#fde3f4"}" transform="rotate(${k * 45} 32 29)"/>`,
        ).join("")}
        <circle cx="32" cy="29" r="5" fill="#ffd878"/>
        <circle cx="32" cy="29" r="2.3" fill="#fff6d6"/>
      </g>`;
    case 5: // Tall rose snapdragon / pink lupine spire
      return `<g class="flHead">
        <ellipse cx="27.5" cy="42" rx="5.2" ry="4" fill="#d975a4"/>
        <ellipse cx="36.5" cy="41" rx="5.2" ry="4" fill="#f29cc4"/>
        <ellipse cx="28" cy="34.5" rx="4.8" ry="3.8" fill="#f29cc4"/>
        <ellipse cx="36" cy="33.5" rx="4.8" ry="3.8" fill="#ffbad9"/>
        <ellipse cx="29" cy="27" rx="4.2" ry="3.5" fill="#ffbad9"/>
        <ellipse cx="35" cy="26.5" rx="4.2" ry="3.5" fill="#f29cc4"/>
        <ellipse cx="32" cy="19.5" rx="3.9" ry="4.8" fill="#ffd9ec"/>
        <ellipse cx="32" cy="13.5" rx="2.5" ry="3.4" fill="#fff0f8"/>
      </g>`;
    case 6: // Sky-mint bellflower / anemone
      return `<g class="flHead">
        ${Array.from(
          { length: 6 },
          (_, k) =>
            `<path d="M32 29 C26 19 27 12 32 12 C37 12 38 19 32 29 Z" fill="${k % 2 ? "#8fe0dc" : "#d4faf8"}" transform="rotate(${k * 60} 32 29)"/>`,
        ).join("")}
        <circle cx="32" cy="29" r="4.8" fill="#ffe68f"/>
        <circle cx="32" cy="29" r="2.2" fill="#fffbe8"/>
      </g>`;
    default: // Warm coral-rose peony
      return `<g class="flHead">
        ${Array.from(
          { length: 6 },
          (_, k) =>
            `<circle cx="${(32 + Math.cos((k * Math.PI) / 3) * 7.6).toFixed(1)}" cy="${(29 + Math.sin((k * Math.PI) / 3) * 6.8).toFixed(1)}" r="7.2" fill="${k % 2 ? "#ff9b8e" : "#ffc5bc"}"/>`,
        ).join("")}
        <circle cx="32" cy="29" r="6.2" fill="#ffd8d0"/>
        <circle cx="32" cy="29" r="3.4" fill="#ffe494"/>
      </g>`;
  }
}

export function meadowFlowerSvg(i, bloomed = false) {
  return `<svg class="meadowSvg ${bloomed ? "bloomed" : ""}" viewBox="0 0 64 120" aria-hidden="true">
    <g class="flSprout">
      <path class="stemLine" d="M32 116 L32 103" fill="none" stroke-width="2.6" stroke-linecap="round"/>
      <path class="flLeaf" d="M32 106 C24 103 19 96 22 93 C27 93 31 99 32 106 Z"/>
      <path class="flLeaf" d="M32 106 C40 103 45 96 42 93 C37 93 33 99 32 106 Z"/>
    </g>
    <g class="flStem">
      <path class="stemLine" d="M32 116 Q30 78 32 34" fill="none" stroke-width="3" stroke-linecap="round"/>
      <path class="flLeaf flLeafL" d="M31 92 C19 88 13 79 15 73 C23 74 29 81 31 92 Z"/>
      <path class="flLeaf flLeafR" d="M32 78 C44 74 50 65 48 59 C40 60 34 67 32 78 Z"/>
    </g>
    <g class="flBlossom">
      <circle class="flHalo" cx="32" cy="29" r="22" fill="var(--hue)"/>
      ${flowerHeadSvg(i)}
    </g>
  </svg>`;
}

export function miniBloom(i, bloomed = false, cls = "tileBloom", customHue = "") {
  const hue = customHue || colors[i % 8];
  return `<span aria-hidden="true" class="${cls} ${bloomed ? "bloomed" : ""}" style="--hue:${hue}">
    <svg viewBox="0 0 40 50" aria-hidden="true">
      <g class="mbSprout">
        <path class="stemLine" d="M20 47 L20 39" fill="none" stroke-width="2.2" stroke-linecap="round"/>
        <path class="flLeaf" d="M20 41 C14.5 39 11.5 34.5 13.5 32.5 C16.5 32.5 19.2 36.5 20 41 Z"/>
        <path class="flLeaf" d="M20 41 C25.5 39 28.5 34.5 26.5 32.5 C23.5 32.5 20.8 36.5 20 41 Z"/>
      </g>
      <g class="mbStem">
        <path class="stemLine" d="M20 47 Q19 32 20 17" fill="none" stroke-width="2.4" stroke-linecap="round"/>
        <path class="flLeaf flLeafL" d="M19.5 37 C12.5 35 9.5 30 11 26.5 C15 27 18.5 31 19.5 37 Z"/>
        <path class="flLeaf flLeafR" d="M20.5 31 C27.5 29 30.5 24 29 20.5 C25 21 21.5 25 20.5 31 Z"/>
      </g>
      <g class="mbHead" transform="translate(-12,-12)">
        ${flowerHeadSvg(i)}
      </g>
    </svg>
  </span>`;
}

export function meadowCat() {
  return `<button type="button" class="meadowCat" data-do="petCat" aria-label="Pet the meadow cat" title="Pet the meadow cat">
    <span class="catBubble" aria-hidden="true"></span>
    <span class="catHearts" aria-hidden="true"></span>
    <svg class="catSvg" viewBox="0 0 120 108" aria-hidden="true">
      <defs>
        <linearGradient id="catFur" x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stop-color="#fdebd4"/>
          <stop offset="52%" stop-color="#f4cfa8"/>
          <stop offset="100%" stop-color="#e3ad7d"/>
        </linearGradient>
        <linearGradient id="catTailGrad" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stop-color="#e2a876"/>
          <stop offset="68%" stop-color="#f3cca5"/>
          <stop offset="100%" stop-color="#fff8ef"/>
        </linearGradient>
        <radialGradient id="catBelly" cx="50%" cy="42%" r="58%">
          <stop offset="0%" stop-color="#fffcf7"/>
          <stop offset="100%" stop-color="#fae9d4"/>
        </radialGradient>
        <linearGradient id="catCollar" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#d9728f"/>
          <stop offset="100%" stop-color="#b85a82"/>
        </linearGradient>
      </defs>
      <!-- Soft grounded grass shadow -->
      <ellipse class="catShadow" cx="57" cy="96" rx="34" ry="7.5" fill="#130c1e" opacity="0.34"/>
      <ellipse cx="57" cy="95" rx="24" ry="4.5" fill="#130c1e" opacity="0.22"/>
      <g class="catBody">
        <!-- Plumed expressive curling tail -->
        <g class="catTail">
          <path d="M78 82 C99 81 112 67 107 51 C104 42 94 42 93 50 C92 57 98 63 87 69 C82 72 77 73 73 74" fill="none" stroke="url(#catTailGrad)" stroke-width="10.5" stroke-linecap="round"/>
          <path d="M107 51 C105 44 97 43 94 49" fill="none" stroke="#fffaf2" stroke-width="6.5" stroke-linecap="round" opacity="0.9"/>
          <path d="M96 67 Q100 63 102 59" fill="none" stroke="#cf8f5e" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
        </g>

        <!-- Cozy sitting haunches & chest -->
        <path d="M30 85 C27 65 37 51 56 51 C75 51 85 65 82 85 C80 94 70 96 56 96 C42 96 32 94 30 85 Z" fill="url(#catFur)" stroke="#b37850" stroke-opacity="0.35" stroke-width="1.2"/>
        <!-- Soft cream chest tuft -->
        <path d="M43 65 C43 58 69 58 69 65 C71 78 65 92 56 92 C47 92 41 78 43 65 Z" fill="url(#catBelly)"/>
        <!-- Subtle tabby shoulder markings -->
        <path d="M35 67 Q41 64 45 68 M33 74 Q39 72 43 75 M77 67 Q71 64 67 68 M79 74 Q73 72 69 75" fill="none" stroke="#cc8d5c" stroke-width="2.2" stroke-linecap="round" opacity="0.55"/>
        <!-- Tiny cozy ribbon collar + golden bell -->
        <path d="M41 59 Q56 66 71 59" fill="none" stroke="url(#catCollar)" stroke-width="3.6" stroke-linecap="round"/>
        <circle cx="56" cy="65.5" r="3.4" fill="#ffd978" stroke="#c48a28" stroke-width="0.9"/>
        <circle cx="55.1" cy="64.5" r="1" fill="#fff9db"/>
        <!-- Dainty tucked front paws with toe lines -->
        <ellipse cx="45.5" cy="91.5" rx="8.2" ry="5.2" fill="#fffaf3" stroke="#cfa482" stroke-width="0.9"/>
        <path d="M43 94.5 L43.5 91.5 M46.5 95 L46.5 91.8" stroke="#cfa482" stroke-width="0.9" stroke-linecap="round"/>
        <ellipse cx="66.5" cy="91.5" rx="8.2" ry="5.2" fill="#fffaf3" stroke="#cfa482" stroke-width="0.9"/>
        <path d="M65.5 95 L65.5 91.8 M69 94.5 L68.5 91.5" stroke="#cfa482" stroke-width="0.9" stroke-linecap="round"/>

        <!-- Expressive Cat Head -->
        <g class="catHead">
          <!-- Left ear -->
          <g class="catEarL">
            <path d="M34 38 L27 14 C27 11.5 30 11 32 13 L48 26 Z" fill="url(#catFur)" stroke="#b37850" stroke-opacity="0.38" stroke-width="1.2" stroke-linejoin="round"/>
            <path d="M35 34 L30.5 18.5 L44 27.5 Z" fill="#f7b6c4" opacity="0.9"/>
            <path d="M35 28 Q37 26 39 29" fill="none" stroke="#fff5ec" stroke-width="1.4" stroke-linecap="round"/>
          </g>
          <!-- Right ear -->
          <g class="catEarR">
            <path d="M78 38 L85 14 C85 11.5 82 11 80 13 L64 26 Z" fill="url(#catFur)" stroke="#b37850" stroke-opacity="0.38" stroke-width="1.2" stroke-linejoin="round"/>
            <path d="M77 34 L81.5 18.5 L68 27.5 Z" fill="#f7b6c4" opacity="0.9"/>
            <path d="M77 28 Q75 26 73 29" fill="none" stroke="#fff5ec" stroke-width="1.4" stroke-linecap="round"/>
          </g>

          <!-- Fluffy round cheeks & head silhouette -->
          <path d="M29 44 C28 29 40 21 56 21 C72 21 84 29 83 44 C84 53 74 61 56 61 C38 61 28 53 29 44 Z" fill="url(#catFur)" stroke="#b37850" stroke-opacity="0.35" stroke-width="1.2"/>
          <!-- Fluffy cheek tufts -->
          <path d="M29 44 L25 46 L29.5 49 M83 44 L87 46 L82.5 49" fill="#f5d4b0"/>
          <!-- Soft muzzle cream -->
          <ellipse cx="56" cy="50.5" rx="13" ry="8.5" fill="#fffaf3" opacity="0.92"/>
          <!-- Forehead tabby M stripes -->
          <path d="M51 23 Q56 27.5 61 23 M52.5 28 Q56 31.5 59.5 28 M56 22.5 L56 30" fill="none" stroke="#c88652" stroke-width="2" stroke-linecap="round" opacity="0.72"/>
          <!-- Cheek tabby stripes -->
          <path d="M31 40 L36.5 41.5 M30.5 44.5 L36 45 M81 40 L75.5 41.5 M81.5 44.5 L76 45" stroke="#c88652" stroke-width="1.6" stroke-linecap="round" opacity="0.5"/>

          <!-- Rosy watercolor blush cheeks -->
          <ellipse class="catBlush" cx="38.5" cy="49" rx="5.5" ry="3.2" fill="#f58fa8" opacity="0.48"/>
          <ellipse class="catBlush" cx="73.5" cy="49" rx="5.5" ry="3.2" fill="#f58fa8" opacity="0.48"/>

          <!-- Large glossy Ghibli-cute open eyes -->
          <g class="catEyesOpen">
            <ellipse cx="44.5" cy="42.5" rx="4.4" ry="5" fill="#2b1e38"/>
            <ellipse cx="44.5" cy="44.5" rx="3.2" ry="2.2" fill="#6b508a" opacity="0.65"/>
            <circle cx="43.1" cy="40.5" r="1.7" fill="#ffffff"/>
            <circle cx="46.2" cy="44.2" r="0.85" fill="#ffffff" opacity="0.9"/>

            <ellipse cx="67.5" cy="42.5" rx="4.4" ry="5" fill="#2b1e38"/>
            <ellipse cx="67.5" cy="44.5" rx="3.2" ry="2.2" fill="#6b508a" opacity="0.65"/>
            <circle cx="66.1" cy="40.5" r="1.7" fill="#ffffff"/>
            <circle cx="69.2" cy="44.2" r="0.85" fill="#ffffff" opacity="0.9"/>
          </g>
          <!-- Joyful squinting ^ ^ happy eyes when petted -->
          <g class="catEyesHappy">
            <path d="M39.5 43.5 Q44.5 37.5 49.5 43.5" fill="none" stroke="#2b1e38" stroke-width="2.6" stroke-linecap="round"/>
            <path d="M62.5 43.5 Q67.5 37.5 72.5 43.5" fill="none" stroke="#2b1e38" stroke-width="2.6" stroke-linecap="round"/>
          </g>

          <!-- Cute pink nose + :3 smile -->
          <path d="M53.6 47.4 Q56 46.4 58.4 47.4 Q56 50.6 53.6 47.4 Z" fill="#eb849c"/>
          <path d="M56 49.8 Q53.5 53.4 50.2 51.8 M56 49.8 Q58.5 53.4 61.8 51.8" fill="none" stroke="#6c4b52" stroke-width="1.65" stroke-linecap="round"/>

          <!-- Delicate whiskers -->
          <path d="M22 45 L33 46.5 M21 50 L33 49.5 M24 54.5 L34 52.5 M90 45 L79 46.5 M91 50 L79 49.5 M88 54.5 L78 52.5" stroke="#856555" stroke-width="1.2" stroke-linecap="round" opacity="0.68"/>
        </g>
      </g>
    </svg>
  </button>`;
}

export function meadowPlants(items, button, escape, allBloomed) {
  const heights = [0.96, 1.08, 1.04, 1.14, 0.94, 1.08, 0.98, 1.04];
  return `<div class="meadowGarden ${allBloomed ? "allBloomed" : ""} ${items.length === 0 ? "isEmpty" : ""}" role="group" aria-label="Daily meadow flowers">${items
    .map(
      (a, i) =>
        `<div class="meadowSlot" data-idx="${i}" data-key="${escape(a.key || "")}" style="--j:${i};--hue:${a.color || colors[i % 8]};--growH:${heights[i % 8]}">${button(
          a.action,
          a.label,
          meadowFlowerSvg(i, a.on) +
            '<span class="tip" role="tooltip"><strong>' +
            escape(a.title) +
            "</strong><small>" +
            escape(a.info) +
            "</small></span>",
          "meadowPlant " + (a.on ? "bloomed" : ""),
          a.id,
          `aria-pressed="${a.on ? "true" : "false"}" data-idx="${i}"`,
        )}</div>`,
    )
    .join("")}</div>`;
}

export function floatingLights(items, button, escape, litAll) {
  return `<div class="cord ${litAll ? "allLit" : ""} ${items.length === 0 ? "isEmpty" : ""}" role="group" aria-label="Daily pond lights">${items
    .map(
      (a, i) =>
        `<div class="pendant" data-idx="${i}" data-key="${escape(a.key || "")}" style="--j:${i};--hue:${a.color || colors[i % 8]};--length:${[23, 13, 27, 14, 24, 15, 25, 17][i % 8]}px">${button(
          a.action,
          a.label,
          jewel(i, a.on, a.color || "") +
            '<span class="tip" role="tooltip"><strong>' +
            escape(a.title) +
            "</strong><small>" +
            escape(a.info) +
            "</small></span>",
          "hang " + (a.on ? "lit" : ""),
          a.id,
          `aria-pressed="${a.on ? "true" : "false"}" data-idx="${i}"`,
        )}</div>`,
    )
    .join("")}</div>`;
}

let observer;
export function positionLights() {
  const c = document.querySelector(".cord, .meadowGarden");
  observer?.disconnect();
  if (!c) return;
  const isGarden = c.classList.contains("meadowGarden");
  const slots = [...c.querySelectorAll(isGarden ? ".meadowSlot" : ".pendant")];
  const layout = () => {
    const narrow = window.innerWidth <= 600;
    slots.forEach((el, i) => {
      const x = (i + 0.5) / slots.length;
      el.style.left = x * 100 + "%";
      if (isGarden) {
        // Gentle rolling meadow contour so flowers feel organically rooted
        const contour = Math.sin(x * Math.PI * 1.8 + 0.4) * (narrow ? 4 : 7);
        el.style.bottom = (narrow ? 4 : 6) + contour + "px";
      } else {
        el.style.top =
          50 + Math.sin(x * Math.PI * 2) * (narrow ? 10 : 14) + "%";
      }
      const halfTip = narrow ? 64 : 78;
      const shift = Math.max(
        halfTip - c.clientWidth * x,
        Math.min(0, c.clientWidth * (1 - x) - halfTip),
      );
      el.style.setProperty("--shift", shift + "px");
    });
  };
  layout();
  observer = new ResizeObserver(layout);
  observer.observe(c);
}

let pointer = { x: 0, y: 0, inside: false };
let smoothPointer = { x: 0, y: 0, inside: 0 };
let frame = 0;
let canvasObserver = null;
const touchRipples = [];
const pebbleDrops = [];
const glints = Array.from({ length: 56 }, (_, i) => ({
  x: Math.random(),
  y: Math.random(),
  speed: 0.012 + Math.random() * 0.055,
  size: 0.45 + Math.random() ** 2.6 * 1.85,
  phase: i * 0.78,
}));

export function addPondRipple(x, y) {
  if (reduce.matches) return;
  touchRipples.push({ x, y, born: performance.now() });
  if (touchRipples.length > 8) touchRipples.shift();
}

export function addPebbleDrop(x, y, hue = "#ffe8ae") {
  if (reduce.matches) return;
  const born = performance.now();
  const droplets = Array.from({ length: 5 }, (_, i) => {
    const spread = (i - 2) * 0.42 + (Math.random() - 0.5) * 0.2;
    return {
      vx: spread * 34,
      vy: -(22 + Math.random() * 18),
      size: 1.2 + Math.random() * 1.1,
    };
  });
  pebbleDrops.push({ x, y, hue, born, droplets });
  if (pebbleDrops.length > 10) pebbleDrops.shift();
}

function triggerPebbleDropForEl(hangEl) {
  if (!hangEl || reduce.matches) return;
  const heroEl = hangEl.closest(".hero.pond");
  if (!heroEl) return;
  const hr = heroEl.getBoundingClientRect();
  const pr = hangEl.getBoundingClientRect();
  const cx = pr.left - hr.left + pr.width / 2;
  const cy = pr.top - hr.top + pr.height * 0.74;
  const idx = Number(hangEl.dataset.idx ?? 0);
  addPebbleDrop(cx, cy, colors[idx % 8]);

  // Tactile CSS dip-and-rebound drop pulse on the pebble itself
  hangEl.classList.remove("dropping");
  void hangEl.offsetWidth;
  hangEl.classList.add("dropping");
  hangEl.addEventListener(
    "animationend",
    () => hangEl.classList.remove("dropping"),
    { once: true },
  );
}

let sceneCleanup = null;

export function startScene() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (canvasObserver) {
    canvasObserver.disconnect();
    canvasObserver = null;
  }
  sceneCleanup?.();
  sceneCleanup = null;

  const canvas = document.querySelector(".weather");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const isMeadow = Boolean(canvas.closest(".meadow"));
  let prev = performance.now();
  let visible = true;

  const canAnimate = () =>
    canvas.isConnected && !document.hidden && visible && !reduce.matches;

  const ensureRunning = (drawOneStatic = false) => {
    if (!canvas.isConnected) {
      stopLoop();
      return;
    }
    if (canAnimate()) {
      if (!frame) {
        prev = performance.now();
        frame = requestAnimationFrame(weather);
      }
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
      if (drawOneStatic && !document.hidden && visible) {
        renderFrame(performance.now());
      }
    }
  };

  const stopLoop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (canvasObserver) {
      canvasObserver.disconnect();
      canvasObserver = null;
    }
    document.removeEventListener("visibilitychange", onVis);
  };

  const onVis = () => ensureRunning(false);
  document.addEventListener("visibilitychange", onVis);
  sceneCleanup = stopLoop;

  if ("IntersectionObserver" in window) {
    canvasObserver = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        ensureRunning(false);
      },
      { threshold: 0 },
    );
    canvasObserver.observe(canvas);
  }

  const lanterns = [
    { x: 0.22, y: 0.34, s: 0.95, speed: 0.0065, ph: 0.2 },
    { x: 0.35, y: 0.26, s: 0.82, speed: 0.0085, ph: 1.5 },
    { x: 0.49, y: 0.22, s: 1.02, speed: 0.0058, ph: 2.8 },
    { x: 0.61, y: 0.36, s: 0.74, speed: 0.0075, ph: 4.1 },
    { x: 0.13, y: 0.41, s: 0.68, speed: 0.007, ph: 5.3 },
  ];
  let dayBlend = canvas.closest(".daylight") ? 1 : 0;

  const mix = (a, b, k) => a + (b - a) * k;
  const rgb = (c1, c2, k, a = 1) =>
    `rgba(${Math.round(mix(c1[0], c2[0], k))},${Math.round(mix(c1[1], c2[1], k))},${Math.round(mix(c1[2], c2[2], k))},${a})`;

  // Atmospheric living overlay on top of painted meadow.webp / meadow-day.webp
  function drawMeadow(w, h, t, isDay, dt) {
    const target = isDay ? 1 : 0;
    dayBlend = reduce.matches
      ? target
      : dayBlend + (target - dayBlend) * Math.min(1, dt * 3.8);
    const k = dayBlend;
    const nightAlpha = Math.max(0, 1 - k * 1.15);
    const dayAlpha = Math.max(0, (k - 0.1) / 0.9);

    // 1. Night: subtle twinkling stars + floating warm sky lanterns over the lake
    if (nightAlpha > 0.02) {
      ctx.save();
      for (let i = 0; i < 24; i++) {
        const rx = Math.abs(Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1;
        const ry = Math.abs(Math.sin(i * 269.5 + 183.3) * 43758.5453) % 1;
        const sx = (0.04 + rx * 0.92) * w;
        const sy = (0.04 + ry * 0.34) * h;
        const tw = (0.18 + 0.58 * (0.5 + 0.5 * Math.sin(t / 1150 + i * 1.7))) * nightAlpha;
        ctx.fillStyle = "#f4ecff";
        ctx.globalAlpha = tw;
        ctx.beginPath();
        ctx.arc(sx, sy, 0.65 + (i % 3) * 0.38, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const ln of lanterns) {
        const driftY = reduce.matches ? 0 : ((t * ln.speed * 0.001 + ln.ph) % 1) * 0.22;
        const lx = (ln.x + (reduce.matches ? 0 : Math.sin(t / 3000 + ln.ph) * 0.01)) * w;
        const ly = (ln.y + 0.13 - driftY) * h;
        const glowR = 15 * ln.s;
        const g = ctx.createRadialGradient(lx, ly, 1, lx, ly, glowR);
        g.addColorStop(0, `rgba(255, 224, 150, ${(0.58 * nightAlpha).toFixed(3)})`);
        g.addColorStop(0.45, `rgba(255, 178, 96, ${(0.18 * nightAlpha).toFixed(3)})`);
        g.addColorStop(1, "rgba(255, 160, 80, 0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(lx, ly, glowR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255, 234, 184, ${(0.88 * nightAlpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(lx - 2.8 * ln.s, ly - 4 * ln.s, 5.6 * ln.s, 7.6 * ln.s, 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Day: soft atmospheric morning sunbeams over the mountain valley
    if (dayAlpha > 0.02) {
      ctx.save();
      const sunX = w * 0.48;
      const sunY = h * 0.22;
      for (let b = 0; b < 5; b++) {
        const ang = Math.PI * (0.22 + b * 0.14);
        ctx.save();
        ctx.translate(sunX, sunY);
        ctx.rotate(ang);
        const bg = ctx.createLinearGradient(0, 0, w * 0.34, 0);
        bg.addColorStop(0, `rgba(255, 242, 204, ${(0.15 * dayAlpha).toFixed(3)})`);
        bg.addColorStop(1, "rgba(255, 232, 186, 0)");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(0, -4);
        ctx.lineTo(w * 0.34, -22);
        ctx.lineTo(w * 0.34, 22);
        ctx.lineTo(0, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // 3. Delicate shimmering water reflection glints on the painted lake surface
    if (!reduce.matches) {
      ctx.save();
      const lakeTop = h * 0.56;
      const lakeSpan = h * 0.21;
      const reflX = w * 0.48;
      for (let r = 0; r < 8; r++) {
        const ry = lakeTop + r * (lakeSpan / 8);
        const rw = (18 + (8 - r) * 4.5) * (0.82 + 0.18 * Math.sin(t / 760 + r * 1.2));
        const rx = reflX + Math.sin(t / 1350 + r) * 5;
        ctx.fillStyle = rgb([240, 224, 255], [255, 246, 218], k, (0.28 - r * 0.024));
        ctx.beginPath();
        ctx.roundRect(rx - rw / 2, ry, rw, 1.5, 1);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function renderFrame(t) {
    if (!canvas.isConnected || document.hidden || !visible) {
      prev = t;
      return;
    }
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const d = Math.min(window.devicePixelRatio || 1, 2);
    if (
      canvas.width !== Math.round(w * d) ||
      canvas.height !== Math.round(h * d)
    ) {
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
    }
    ctx.clearRect(0, 0, w, h);
    const elapsed = Math.min(50, Math.max(0, t - prev)) / 1000;
    prev = t;
    const follow = Math.min(1, elapsed * 10);
    smoothPointer.x += (pointer.x - smoothPointer.x) * follow;
    smoothPointer.y += (pointer.y - smoothPointer.y) * follow;
    smoothPointer.inside += ((pointer.inside ? 1 : 0) - smoothPointer.inside) * Math.min(1, elapsed * 8);
    const isDay = Boolean(canvas.closest(".daylight"));

    if (isMeadow) drawMeadow(w, h, t, isDay, elapsed);

    // Firefly glints and sunlit sparkles (native 60/120fps + damped pointer response)
    for (const p of glints.slice(0, 42)) {
      if (!reduce.matches) {
        p.y = (p.y + elapsed * p.speed * -0.36 + 1) % 1;
        p.x =
          (p.x +
            elapsed * (Math.cos(t / 2200 + p.phase) * 0.008 + 0.0035) +
            1) %
          1;
      }
      const x = p.x * w;
      const y = p.y * h;
      const dx = x - smoothPointer.x;
      const dy = y - smoothPointer.y;
      const near = smoothPointer.inside > 0.02
        ? Math.max(0, 1 - Math.hypot(dx, dy) / 145) * smoothPointer.inside
        : 0;
      const gx = x + dx * near * 0.38;
      const gy = y + dy * near * 0.38;
      const radius = p.size + near * 1.1;
      const pulse = 0.36 + 0.28 * Math.sin(t / 920 + p.phase) + near * 0.28;

      if (radius > 1.05) {
        ctx.beginPath();
        ctx.arc(gx, gy, radius * 2.6, 0, Math.PI * 2);
        ctx.fillStyle = isDay ? "#fff7e0" : isMeadow ? "#e8c8ff" : "#ffe79b";
        ctx.globalAlpha = pulse * (isDay ? 0.14 : 0.18);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(gx, gy, radius, 0, Math.PI * 2);
      ctx.fillStyle = isDay ? "#ffffff" : "#ffebb0";
      ctx.globalAlpha = Math.min(0.9, pulse * (isDay ? 0.75 : 0.9));
      ctx.fill();
    }

    if (!reduce.matches && !isMeadow) {
      ctx.save();
      // Gentle ambient pond rings (avoiding the two koi directly)
      for (const [cx, cy, offset] of [
        [0.44, 0.34, 0],
        [0.18, 0.72, 1.8],
        [0.86, 0.74, 3.4],
      ]) {
        const k = (t / 5800 + offset * 0.29) % 1;
        ctx.lineWidth = 0.85;
        ctx.strokeStyle = isDay ? "#ffffff" : "#ffe8ae";
        ctx.globalAlpha = (isDay ? 0.24 : 0.17) * Math.sin(k * Math.PI);
        ctx.beginPath();
        ctx.ellipse(
          cx * w,
          cy * h,
          10 + k * w * 0.085,
          3.8 + k * h * 0.095,
          -0.12,
          0,
          2 * Math.PI,
        );
        ctx.stroke();
      }

      // Interactive water-drop effects when hovering or tapping pebbles
      for (let i = pebbleDrops.length - 1; i >= 0; i--) {
        const dp = pebbleDrops[i];
        const ageMs = t - dp.born;
        if (ageMs >= 1600) {
          pebbleDrops.splice(i, 1);
          continue;
        }
        // 3 staggered concentric water rings
        for (let rIdx = 0; rIdx < 3; rIdx++) {
          const delay = rIdx * 135;
          const local = (ageMs - delay) / 1180;
          if (local <= 0 || local >= 1) continue;
          const ease = 1 - (1 - local) ** 3;
          const rx = 10 + ease * (52 - rIdx * 8);
          const ry = 4 + ease * (18 - rIdx * 2.5);
          ctx.lineWidth = (1.5 - rIdx * 0.28) * (1 - local * 0.45);
          ctx.strokeStyle = rIdx === 0 ? "#ffffff" : dp.hue;
          ctx.globalAlpha =
            (1 - local) * (isDay ? (rIdx === 0 ? 0.72 : 0.48) : (rIdx === 0 ? 0.56 : 0.45));
          ctx.beginPath();
          ctx.ellipse(dp.x, dp.y, rx, ry, -0.04, 0, Math.PI * 2);
          ctx.stroke();
        }
        // Subtle water-drop splash beads arcing up and landing back into the water
        const dropAge = ageMs / 520;
        if (dropAge < 1) {
          for (const b of dp.droplets) {
            const bx = dp.x + b.vx * dropAge;
            const by = dp.y - 4 + b.vy * dropAge + 0.5 * 96 * dropAge * dropAge;
            ctx.beginPath();
            ctx.arc(bx, by, b.size * (1 - dropAge * 0.35), 0, Math.PI * 2);
            ctx.fillStyle = isDay ? "#ffffff" : "#fff4d6";
            ctx.globalAlpha = (1 - dropAge) * (isDay ? 0.8 : 0.72);
            ctx.fill();
          }
        }
      }

      // Interactive tap/click ripples on pond water
      for (let i = touchRipples.length - 1; i >= 0; i--) {
        const rp = touchRipples[i];
        const age = (t - rp.born) / 1450;
        if (age >= 1) {
          touchRipples.splice(i, 1);
          continue;
        }
        const ease = 1 - (1 - age) ** 3;
        ctx.lineWidth = 1.15 * (1 - age * 0.5);
        ctx.strokeStyle = isDay ? "#ffffff" : "#ffeec2";
        ctx.globalAlpha = (1 - age) * (isDay ? 0.5 : 0.34);
        ctx.beginPath();
        ctx.ellipse(
          rp.x,
          rp.y,
          8 + ease * 58,
          3.5 + ease * 22,
          -0.06,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function weather(t) {
    frame = 0;
    if (!canAnimate()) return;
    renderFrame(t);
    if (canAnimate()) {
      frame = requestAnimationFrame(weather);
    }
  }

  ensureRunning(true);
}

let moveFrame = 0;
let spotHost = null;
let spotOrb = null;

function ensureGlassSpotLayer() {
  if (typeof document === "undefined") return null;
  if (!spotHost || !spotHost.isConnected) {
    spotHost = document.createElement("div");
    spotHost.id = "glassSpotHost";
    spotHost.setAttribute("aria-hidden", "true");
    spotOrb = document.createElement("span");
    spotOrb.className = "glassSpotOrb";
    spotHost.append(spotOrb);
    document.body.append(spotHost);
    // Commit initial opacity:0 style before subsequent opacity:1 transition
    void spotHost.offsetWidth;
  }
  return spotHost;
}

function clearGlassSpotlight() {
  if (spotHost) {
    spotHost.style.opacity = "0";
  }
}

function updatePointerHighlight(target, clientX, clientY) {
  const hero = target?.closest?.(".hero");
  pointer.inside = false;
  if (hero && !reduce.matches) {
    const r = hero.getBoundingClientRect();
    pointer = { x: clientX - r.left, y: clientY - r.top, inside: true };
  }

  // Compositor-isolated pointer-tracking highlight overlay (never touches backdrop-filter surfaces)
  if (!finePointer.matches || reduce.matches || document.querySelector("dialog[open]")) {
    clearGlassSpotlight();
    return;
  }
  const glassEl = target?.closest?.(".card, .tile, .rail");
  if (!glassEl || !glassEl.isConnected) {
    clearGlassSpotlight();
    return;
  }
  const host = ensureGlassSpotLayer();
  if (!host || !spotOrb) return;
  const rect = glassEl.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    clearGlassSpotlight();
    return;
  }
  const radius = glassEl.classList.contains("tile")
    ? "16px"
    : glassEl.classList.contains("rail")
      ? "28px"
      : "var(--rim, 22px)";
  host.style.width = `${rect.width.toFixed(1)}px`;
  host.style.height = `${rect.height.toFixed(1)}px`;
  host.style.borderRadius = radius;
  host.style.transform = `translate3d(${rect.left.toFixed(1)}px, ${rect.top.toFixed(1)}px, 0)`;
  const lx = clientX - rect.left;
  const ly = clientY - rect.top;
  spotOrb.style.transform = `translate3d(${(lx - 130).toFixed(1)}px, ${(ly - 130).toFixed(1)}px, 0)`;
  host.style.opacity = "1";
}

// Hardware-composited custom cursor & isolated reactive glass host cleanly synced across dialogs
const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
export function syncCursorHost() {
  clearGlassSpotlight();
}

function initCustomCursor() {
  const active = finePointer.matches && !reduce.matches;
  document.documentElement.classList.toggle("customCursor", active);
  document.getElementById("cursorLayer")?.remove();
  if (active) {
    ensureGlassSpotLayer();
  } else {
    clearGlassSpotlight();
  }
}

initCustomCursor();
finePointer.addEventListener("change", initCustomCursor);
reduce.addEventListener?.("change", initCustomCursor);
window.addEventListener("scroll", clearGlassSpotlight, { passive: true });
window.addEventListener("blur", clearGlassSpotlight);

document.addEventListener(
  "pointermove",
  (e) => {
    const target = e.target;
    const cx = e.clientX;
    const cy = e.clientY;
    cancelAnimationFrame(moveFrame);
    moveFrame = requestAnimationFrame(() => updatePointerHighlight(target, cx, cy));
  },
  { passive: true },
);

document.addEventListener("pointerout", (e) => {
  if (!e.relatedTarget) {
    pointer.inside = false;
    clearGlassSpotlight();
  }
});

document.addEventListener("pointerdown", (e) => {
  updatePointerHighlight(e.target, e.clientX, e.clientY);
  const hangEl = e.target.closest(".cord .hang");
  if (hangEl) {
    triggerPebbleDropForEl(hangEl);
  } else {
    const heroEl = e.target.closest(".hero.pond");
    if (heroEl && !reduce.matches) {
      const hr = heroEl.getBoundingClientRect();
      addPondRipple(e.clientX - hr.left, e.clientY - hr.top);
    }
  }
  const el = e.target.closest(".tile,.glass,.primary,.pour");
  if (!el || reduce.matches) return;
  const r = el.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.className = "ripple";
  ring.style.left = e.clientX - r.left + "px";
  ring.style.top = e.clientY - r.top + "px";
  el.append(ring);
  ring.addEventListener("animationend", () => ring.remove(), { once: true });
});

// Cross-highlight between floating pond pebbles / meadow flowers and matching habit tiles
let linkedIdx = null;
let lastDroppedHang = null;
function setLinked(idx) {
  if (linkedIdx === idx) return;
  document
    .querySelectorAll(".linked")
    .forEach((n) => n.classList.remove("linked"));
  linkedIdx = idx;
  if (idx == null || idx === "") return;
  document
    .querySelector(`.pendant[data-idx="${idx}"], .meadowSlot[data-idx="${idx}"]`)
    ?.classList.add("linked");
  document.querySelector(`.tile[data-idx="${idx}"]`)?.classList.add("linked");
}

document.addEventListener("pointerover", (e) => {
  const hang = e.target.closest(".cord .hang");
  if (hang && hang !== lastDroppedHang) {
    lastDroppedHang = hang;
    triggerPebbleDropForEl(hang);
  }
  const target = e.target.closest(
    ".tile[data-idx], .hang[data-idx], .meadowPlant[data-idx]",
  );
  if (target) setLinked(target.dataset.idx);
});
document.addEventListener("pointerout", (e) => {
  const fromHang = e.target.closest(".cord .hang");
  const toHang = e.relatedTarget?.closest?.(".cord .hang");
  if (fromHang && fromHang !== toHang) lastDroppedHang = null;

  const from = e.target.closest(
    ".tile[data-idx], .hang[data-idx], .meadowPlant[data-idx]",
  );
  if (!from) return;
  const to = e.relatedTarget?.closest?.(
    ".tile[data-idx], .hang[data-idx], .meadowPlant[data-idx]",
  );
  if (!to) setLinked(null);
});
document.addEventListener("focusin", (e) => {
  const hang = e.target.closest(".cord .hang");
  if (hang) triggerPebbleDropForEl(hang);
  const target = e.target.closest(
    ".tile[data-idx], .hang[data-idx], .meadowPlant[data-idx]",
  );
  setLinked(target ? target.dataset.idx : null);
});
document.addEventListener("focusout", (e) => {
  const to = e.relatedTarget?.closest?.(
    ".tile[data-idx], .hang[data-idx], .meadowPlant[data-idx]",
  );
  if (!to) setLinked(null);
});

reduce.addEventListener("change", startScene);
