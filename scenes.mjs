// Engine-agnostic scene builders. `w` is a world adapter from engines.mjs.

// Deterministic jitter so piles tumble identically across engines and runs.
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5);
}

function pyramid(base) {
  return (w) => {
    w.addBox(false, 0, -1, 0, 400, 1, 400);
    const h = 0.5;
    for (let i = 0; i < base; i++) {
      const y = (2 * i + 1) * h;
      for (let j = i; j < base; j++) {
        w.addBox(true, (i + 1) * h + 2 * (j - i) * h - h * base, y, 0, h, h, h);
      }
    }
  };
}

// `layers` grids of 16x16 bodies dropped into a walled pit.
function pile(kind, layers) {
  return (w) => {
    const n = 16, spacing = 1.25;
    pit(w, (n * spacing) / 2 + 1, 40);
    const rand = lcg(1234);
    let index = 0;
    for (let l = 0; l < layers; l++) {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < n; k++) {
          const x = (i - (n - 1) / 2) * spacing + rand() * 0.2;
          const z = (k - (n - 1) / 2) * spacing + rand() * 0.2;
          const y = 1 + l * spacing;
          const box = kind === "box" || (kind === "mixed" && index % 2 === 0);
          if (box) w.addBox(true, x, y, z, 0.5, 0.5, 0.5);
          else w.addSphere(true, x, y, z, 0.5);
          index++;
        }
      }
    }
  };
}

// Point clouds for 16 chunky convex shapes about 1 unit across, shared by every engine.
const hullShapes = (() => {
  const rand = lcg(99), shapes = [];
  for (let s = 0; s < 16; s++) {
    const points = new Float32Array(12 * 3);
    for (let i = 0; i < 12; i++) {
      const x = rand(), y = rand(), z = rand();
      const scale = (0.4 + 0.2 * (rand() + 0.5)) / Math.hypot(x, y, z);
      points.set([x * scale, y * scale, z * scale], i * 3);
    }
    shapes.push(points);
  }
  return shapes;
})();

function pit(w, half, wallH) {
  w.addBox(false, 0, -1, 0, half + 2, 1, half + 2);
  w.addBox(false, -half - 1, wallH, 0, 1, wallH, half + 2);
  w.addBox(false, half + 1, wallH, 0, 1, wallH, half + 2);
  w.addBox(false, 0, wallH, -half - 1, half + 2, wallH, 1);
  w.addBox(false, 0, wallH, half + 1, half + 2, wallH, 1);
}

function hullPile(layers) {
  return (w) => {
    const n = 16, spacing = 1.25;
    pit(w, (n * spacing) / 2 + 1, 40);
    const rand = lcg(1234);
    let index = 0;
    for (let l = 0; l < layers; l++) {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < n; k++) {
          const x = (i - (n - 1) / 2) * spacing + rand() * 0.2;
          const z = (k - (n - 1) / 2) * spacing + rand() * 0.2;
          w.addHull(true, x, 1 + l * spacing, z, hullShapes[index++ % hullShapes.length]);
        }
      }
    }
  };
}

// `side` x `side` separate towers: many small islands instead of one big one.
function stacks(side, height) {
  return (w) => {
    w.addBox(false, 0, -1, 0, 400, 1, 400);
    for (let i = 0; i < side; i++) {
      for (let k = 0; k < side; k++) {
        for (let j = 0; j < height; j++) w.addBox(true, (i - side / 2) * 4, 0.5 + j, (k - side / 2) * 4, 0.5, 0.5, 0.5);
      }
    }
  };
}

// A level's worth of static geometry with a few hundred bodies moving through it.
const CITY = 100, BLOCK = 3;
function city(w) {
  w.addBox(false, 0, -1, 0, 400, 1, 400);
  const rand = lcg(7);
  for (let i = 0; i < CITY; i++) {
    for (let k = 0; k < CITY; k++) {
      const h = 0.5 + 2.5 * (rand() + 0.5);
      w.addBox(false, (i - CITY / 2) * BLOCK, h, (k - CITY / 2) * BLOCK, 1, h, 1);
    }
  }
  for (let i = 0; i < 512; i++) {
    w.addBox(true, rand() * CITY * BLOCK * 0.9, 10 + 10 * (rand() + 0.5), rand() * CITY * BLOCK * 0.9, 0.4, 0.4, 0.4);
  }
}

// Bodies already at rest on the ground, with sleeping on: what an idle world costs.
function resting(w) {
  w.addBox(false, 0, -1, 0, 400, 1, 400);
  for (let i = 0; i < 64; i++) {
    for (let k = 0; k < 80; k++) w.addBox(true, (i - 32) * 1.5, 0.5, (k - 40) * 1.5, 0.5, 0.5, 0.5);
  }
}

// Chains of spheres on ball joints, released horizontal. Links don't touch, so this times joints alone.
function chains(count, links) {
  return (w) => {
    const gap = 0.5;
    for (let c = 0; c < count; c++) {
      const z = (c - count / 2) * 1.5;
      let previous = w.addAnchor(0, 30, z);
      for (let i = 1; i <= links; i++) {
        const link = w.addSphere(true, i * gap, 30, z, 0.2);
        w.addJoint(previous, link, i === 1 ? 0 : (i - 0.5) * gap, 30, z);
        previous = link;
      }
    }
  };
}

// 6 floats per ray, origin then translation: half straight down, half skimming between the blocks.
// The skimming ones start on a street: engines disagree on what a ray that starts inside a shape hits.
function cityRays(count) {
  const rand = lcg(4242), rays = new Float32Array(count * 6), span = CITY * BLOCK;
  for (let i = 0; i < count; i++) {
    const down = i % 2 === 0, angle = rand() * 2 * Math.PI;
    const street = (Math.floor((rand() + 0.5) * CITY) - CITY / 2 + 0.5) * BLOCK;
    rays.set(
      down
        ? [rand() * span, 50, rand() * span, 0, -60, 0]
        : [street, 0.5 + 3 * (rand() + 0.5), rand() * span, 100 * Math.cos(angle), 0, 100 * Math.sin(angle)],
      i * 6,
    );
  }
  return rays;
}

export const scenes = {
  "pyramid-1275": { build: pyramid(50), steps: 300 },
  "boxes-1024": { build: pile("box", 4), steps: 400 },
  "boxes-5120": { build: pile("box", 20), steps: 400 },
  "spheres-5120": { build: pile("sphere", 20), steps: 400 },
  "mixed-2048": { build: pile("mixed", 8), steps: 400 },
  "hulls-2048": { build: hullPile(8), steps: 400, needs: ["hull"] },
  "stacks-3200": { build: stacks(20, 8), steps: 300 },
  "city-10k-static": { build: city, steps: 300 },
  "resting-5120-sleep": { build: resting, steps: 300, sleep: true },
  "chains-2048": { build: chains(64, 32), steps: 400, needs: ["joint"] },
  "raycast-city": { build: city, steps: 60, rays: cityRays(10000), needs: ["ray"] },
};
