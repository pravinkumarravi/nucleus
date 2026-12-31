let count = 0;
const btn = document.getElementById("counter");
if (btn) {
  btn.addEventListener("click", () => {
    count += 1;
    btn.textContent = `Count: ${count}`;
  });
}
