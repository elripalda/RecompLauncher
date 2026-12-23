// Changes to try on top of the page as it is, to see what each part costs.
module.exports = {
  'film-cat': { filmCat: true },
  // The page made as large as the full Big Picture's stage, and iOS draws all of it smaller: the stage is at 1:1.
  'stage-scale': { after: "const st = document.querySelector('.tv-stage'), k = Number(/scale\\(([\\d.]+)/.exec(st.style.transform)[1]); window.iosScale(visualViewport.scale * k); await sleep(1500); return [k, innerWidth, innerHeight, visualViewport.scale, document.querySelector('.tv-stage').style.cssText];" },
  'as-is': { sample: true },
  'no-shade-blur': { css: 'body .ph-bp .ph-bpshade{-webkit-backdrop-filter:none !important;backdrop-filter:none !important}' },
  'phone-gone': { css: '#phone.ph-bpon .ph-ui>:not(.ph-bp):not(.ph-sheet):not(.ph-scrim){display:none !important}' },
  'no-copy': { js: ';addEventListener("DOMContentLoaded", () => { const add = Element.prototype.appendChild; Element.prototype.appendChild = function (n) { if (n.classList && n.classList.contains("ph-bpghost")) n.textContent = ""; return add.call(this, n); }; });' },
  'no-width': { css: '.ph-bpshelf button{transition:none !important}' },
};
