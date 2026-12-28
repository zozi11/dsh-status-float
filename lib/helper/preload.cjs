const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dsf', {
  onState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  },
  dragBegin() {
    ipcRenderer.send('drag-begin');
  },
  dragMove() {
    ipcRenderer.send('drag-move');
  },
  dragEnd() {
    ipcRenderer.send('drag-end');
  },
  activate() {
    ipcRenderer.send('activate');
  },
});
