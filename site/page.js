// The divider between the map and the street.
const stage = document.getElementById('stage');
const cut = document.getElementById('cut');
const slide = () => stage.style.setProperty('--cut', cut.value / 100);
if (innerWidth <= 860) cut.value = 38; // The tank needs more room on a phone.
cut.addEventListener('input', slide);
slide();

// Three drawings of one city block: outlines, then buildings, then a landmark.
// Ground coordinates run from 0 to 10 along both edges of the block, u is up.
const at = (x, y, u = 0) => [180 + (x - y) * 17, 76 + (x + y) * 8.7 - u * 17];
const shape = (points, fill, more = '') => `<path d="M${points.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}Z" fill="${fill}" ${more}/>`;
const flat = (x, y, w, d, fill, more) => shape([at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)], fill, more);

function box(x, y, w, d, h, [top, left, right], rows) {
  const X = x + w, Y = y + d;
  let s = shape([at(x, Y), at(X, Y), at(X, Y, h), at(x, Y, h)], left) + shape([at(X, y), at(X, Y), at(X, Y, h), at(X, y, h)], right) + shape([at(x, y, h), at(X, y, h), at(X, Y, h), at(x, Y, h)], top);
  for (let r = 0; r < rows; r++) {
    const u = (h / rows) * (r + 0.3), v = u + (h / rows) * 0.42;
    for (let k = 0.18; k < w - 0.3; k += 0.62) s += shape([at(x + k, Y, u), at(x + k + 0.32, Y, u), at(x + k + 0.32, Y, v), at(x + k, Y, v)], '#fbe9b0');
    for (let k = 0.18; k < d - 0.3; k += 0.62) s += shape([at(X, y + k, u), at(X, y + k + 0.32, u), at(X, y + k + 0.32, v), at(X, y + k, v)], '#5b4434', 'opacity=".55"');
  }
  return s;
}

const GLASS = ['#d5e8ee', '#7fb0c4', '#5b8fa6'], BRICK = ['#d98b6c', '#b4573c', '#8f3f2a'], STONE = ['#efe2bf', '#cdb98a', '#a99566'];
// Back to front: place, size, height, colours, floors.
const HOUSES = [
  [0.4, 0.4, 2.2, 2.2, 4.4, GLASS, 7], [3.6, 0.4, 2.4, 2.2, 1.8, BRICK, 3], [7.4, 0.4, 2.2, 2.2, 2.6, STONE, 4],
  [0.4, 3.6, 2.2, 2.4, 1.7, STONE, 3], [3.6, 3.6, 2.4, 2.4, 1.2, STONE, 2], [7.4, 3.6, 2.2, 2.4, 1.5, BRICK, 2],
  [0.4, 7.4, 2.2, 2.2, 2.1, BRICK, 3], [3.6, 7.4, 2.4, 2.2, 1.1, STONE, 2],
];

function dome() {
  const [x, y] = at(4.8, 4.8, 1.5);
  return box(3.6, 3.6, 2.4, 2.4, 1.5, STONE, 0)
    + `<path d="M${x - 22} ${y}v-15a22 9 0 0 1 44 0v15a22 9 0 0 1-44 0z" fill="#efe2bf"/><path d="M${x} ${y + 9}v-33h22v24a22 9 0 0 1-22 9z" fill="#cdb98a"/>`
    + `<path d="M${x - 25} ${y - 15}c0-46 50-46 50 0a25 10 0 0 1-50 0z" fill="#e2482f"/><path d="M${x + 4} ${y - 49}c15 3 21 17 21 34a25 10 0 0 1-16 9c4-16 3-32-5-43z" fill="#a92412"/><path d="M${x - 2} ${y - 68}h4v20h-4z" fill="#fff"/>`;
}

function tank() {
  const [x, y] = at(8.6, 8.5);
  return `<g transform="translate(${x} ${y})"><path d="M-21-5 4-17 23-7-2 6z" fill="#8b9a5b"/><path d="M-21-5-2 6v7L-21 2z" fill="#4c5830"/><path d="M-2 6 23-7v7L-2 13z" fill="#39431f"/><path d="M-11-10v-6l11-6 13 6v6L1-3z" fill="#6f7f45"/><path d="m-9-13-26 13" stroke="#4c5830" stroke-width="4" stroke-linecap="round"/></g>`;
}

function draw(id, step) {
  let s = flat(0, 0, 10, 10, '#e6d5a5');
  s += flat(6.35, 0, 0.75, 10, '#7ab3cf') + flat(2.85, 0, 0.5, 10, '#fffdf5') + flat(0, 2.85, 10, 0.5, '#fffdf5') + flat(0, 6.45, 10, 0.5, '#fffdf5');
  s += shape([at(0, 10), at(10, 10), at(10, 10, -0.5), at(0, 10, -0.5)], '#b99f66') + shape([at(10, 0), at(10, 10), at(10, 10, -0.5), at(10, 0, -0.5)], '#9c8450');
  HOUSES.forEach(([x, y, w, d, h, colours, floors], i) => {
    if (step === 1) s += flat(x, y, w, d, '#cdb98a', 'stroke="#241f16" stroke-width="1.800" stroke-linejoin="round"');
    else if (step === 3 && i === 4) s += dome();
    else s += box(x, y, w, d, h, colours, floors);
  });
  if (step === 3) s += tank();
  document.getElementById(id).innerHTML = s;
}
draw('s1', 1);
draw('s2', 2);
draw('s3', 3);
