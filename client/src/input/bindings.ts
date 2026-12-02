// Mapowanie klawiszy na akcje (dane, nie kod). Pad dojdzie jako kolejne źródło.
export type Axis = 'throttle' | 'steer' | 'lift';
export type Button = 'run' | 'handbrake';
export type Action = 'modeWalk' | 'modeCar' | 'modeHeli' | 'modeFly' | 'camera' | 'xray' | 'menu' | 'interact' | 'kick' | 'pick' | 'chat' | 'phone' | 'gun' | 'reload' | 'crouch' | 'deal';

export interface Bindings {
  axes: Record<Axis, { pos: string[]; neg: string[] }>;
  buttons: Record<Button, string[]>;
  actions: Record<Action, string[]>;
}

export const DEFAULT_BINDINGS: Bindings = {
  axes: {
    throttle: { pos: ['KeyW', 'ArrowUp'], neg: ['KeyS', 'ArrowDown'] },
    steer: { pos: ['KeyD', 'ArrowRight'], neg: ['KeyA', 'ArrowLeft'] },
    lift: { pos: ['KeyE', 'Space'], neg: ['KeyQ', 'ControlLeft'] },
  },
  buttons: {
    run: ['ShiftLeft', 'ShiftRight'],
    handbrake: ['Space'],
  },
  actions: {
    modeWalk: ['Digit1'],
    modeCar: ['Digit2', 'KeyG'],
    modeHeli: ['Digit3', 'KeyF'],
    modeFly: ['Digit4'],
    camera: ['KeyV'],
    xray: ['KeyX'],
    menu: ['KeyM'],
    interact: ['KeyE'],
    kick: ['KeyB'],
    pick: ['KeyN'],
    chat: ['KeyT', 'Enter'],
    phone: ['KeyC'],
    // punkt 28 (pieszo): broń do ręki / następna, przeładowanie, kucanie (przełącznik); strzał – lewy, celowanie – prawy przycisk myszy
    gun: ['KeyQ'],
    reload: ['KeyR'],
    crouch: ['KeyZ'],
    // punkt 40: towar – sprzedaż przechodniowi przed sobą; przy własnej uprawie / laboratorium: zbiór albo start
    deal: ['KeyH'],
  },
};
