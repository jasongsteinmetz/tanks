// What the centre of the picture is looking at: names, distance and material of the first things hit.
(() => {
  const T = window.tanks, { stage } = T.view, cam = stage.camera;
  const b = T.link.net?.own?.body ?? T.game.net.own.body;
  return JSON.stringify({ x: b.x, z: b.z, cam: cam.position.toArray().map((v) => +v.toFixed(1)), dir: cam.getWorldDirection(cam.position.clone()).toArray().map((v) => +v.toFixed(2)) });
})()
