// Changes to try on top of the page as it is, to see what each part costs.
module.exports = {
  'as-is': { sample: true, film: true },
  'no-shade-blur': { css: 'body .ph-bp .ph-bpshade{-webkit-backdrop-filter:none !important;backdrop-filter:none !important}' },
  'phone-gone': { css: '#phone.ph-bpon .ph-ui>:not(.ph-bp):not(.ph-sheet):not(.ph-scrim){display:none !important}' },
  'no-copy': { js: ';addEventListener("DOMContentLoaded", () => { const add = Element.prototype.appendChild; Element.prototype.appendChild = function (n) { if (n.classList && n.classList.contains("ph-bpghost")) n.textContent = ""; return add.call(this, n); }; });' },
  'no-width': { css: '.ph-bpshelf button{transition:none !important}' },
};
