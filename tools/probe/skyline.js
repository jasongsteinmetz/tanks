// Hides or shows the towers beyond the map.
((g) => { g.children[1].visible = !g.children[1].visible; return `${g.children[1].visible} ${g.position.toArray()}`; })(window.tanks.view.sky.group)
