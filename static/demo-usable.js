(() => {
  "use strict";

  const diffGrid = document.getElementById("evalDiffGrid");
  if (diffGrid) {
    diffGrid.innerHTML = [
      ["Pair", "GLM 5.3", "lite (flash)"],
      ["Lane", "48 req", "44 req"],
      ["Avg tok/s", "23.1", "21.4"],
      ["Error rate", "0.0%", "2.2%"],
      ["Also", "Qwen3.8 router", "qwen3.8-27b-hermes"],
    ]
      .map(function (row) {
        return "<div class=\"diff-row\"><b>" + row[0] + "</b><span>" + row[1] + "</span><span>" + row[2] + "</span></div>";
      })
      .join("");
  }

  const dots = document.getElementById("deltaDots");
  if (dots) {
    dots.querySelectorAll("text").forEach(function (el) {
      if (el.textContent === "flash faster") el.textContent = "5.3 faster";
      if (el.textContent === "needed pro") el.textContent = "lite faster";
    });
  }
})();
