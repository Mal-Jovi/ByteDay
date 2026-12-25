// A native HTML modal works even in webviews without JavaScript alert delegates.
export function confirmAction(text: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    const message = document.createElement("p");
    message.textContent = text;
    dialog.setAttribute("aria-label", text);
    const buttons = document.createElement("div");
    buttons.className = "actions";
    for (const [title, value] of [
      ["Cancel", "no"],
      [action, "yes"],
    ]) {
      const button = document.createElement("button");
      button.className = value === "yes" ? "primary" : "outline";
      button.textContent = title;
      button.onclick = () => dialog.close(value);
      buttons.append(button);
    }
    dialog.append(message, buttons);
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
