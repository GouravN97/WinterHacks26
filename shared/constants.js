export const ROLE_OPTIONS = [
  { value: 'volunteer', label: 'Volunteer' },
  { value: 'shelter', label: 'Shelter' },
  { value: 'organizer', label: 'Drive organizer' },
];

export const ITEM_TYPES = ['blankets', 'jackets', 'sweaters', 'socks'];

export const RUN_STATUS = Object.freeze({
  AVAILABLE: 'available',
  CLAIMED: 'claimed',
  PICKED_UP: 'picked_up',
  DELIVERED: 'delivered',
  RELEASED: 'released',
});

export const API_ERROR_MESSAGES = Object.freeze({
  BAD_INPUT: 'Check the details and try again.',
  NOT_FOUND: 'This item is no longer available.',
  WRONG_STATUS: 'This bundle has changed. Refresh the board before trying again.',
  NEED_FILLED: 'This shelter’s need has already been filled.',
  BUSY: 'The board is busy right now. Please try again.',
  NETWORK_ERROR: 'Connection lost. Check your signal and try again.',
});
