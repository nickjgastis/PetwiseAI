// A stand-in for the Document PiP / popup window: its own document, events, close and focus.
export function makeWindow() {
    const doc = document.implementation.createHTMLDocument('widget');
    const win = new EventTarget();
    Object.assign(win, {
        document: doc,
        closed: false,
        innerWidth: 340,
        innerHeight: 460,
        navigator: { clipboard: { writeText: jest.fn(() => Promise.resolve()) } },
        focus: jest.fn(),
        resizeTo: jest.fn(),
        close: jest.fn(() => {
            win.closed = true;
        }),
    });
    return win;
}

export function installPip() {
    const windows = [];
    const requestWindow = jest.fn(() => {
        const w = makeWindow();
        windows.push(w);
        return Promise.resolve(w);
    });
    window.documentPictureInPicture = { requestWindow };
    return { requestWindow, windows };
}

export function removePip() {
    delete window.documentPictureInPicture;
}

export const flush = () => new Promise((r) => setTimeout(r, 0));
