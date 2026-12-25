// 프로필 이름을 chrome.storage.local(이 프로필 전용)에 고정 저장. SW가 hello로 이 값을 보고한다.
const input = document.getElementById("profile");
const saved = document.getElementById("saved");

chrome.storage.local.get("profile", (o) => {
  input.value = (o && o.profile) || "";
});

document.getElementById("save").addEventListener("click", () => {
  chrome.storage.local.set({ profile: input.value.trim() }, () => {
    saved.textContent = "Saved";
    setTimeout(() => (saved.textContent = ""), 1500);
  });
});
