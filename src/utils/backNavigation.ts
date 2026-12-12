type BackHandler = () => boolean;

const modalBackStack: Array<{ id: string; close: BackHandler }> = [];

export function registerBackModalHandler(id: string, close: BackHandler): () => void {
  const idx = modalBackStack.findIndex((item) => item.id === id);
  if (idx >= 0) {
    modalBackStack.splice(idx, 1);
  }
  modalBackStack.push({ id, close });

  return () => {
    const removeIdx = modalBackStack.findIndex((item) => item.id === id);
    if (removeIdx >= 0) {
      modalBackStack.splice(removeIdx, 1);
    }
  };
}

export function hasOpenBackModal(): boolean {
  return modalBackStack.length > 0;
}

export function tryHandleTopModalBack(): boolean {
  while (modalBackStack.length > 0) {
    const top = modalBackStack[modalBackStack.length - 1];
    const handled = top.close();
    if (handled) {
      return true;
    }
    modalBackStack.pop();
  }
  return false;
}
