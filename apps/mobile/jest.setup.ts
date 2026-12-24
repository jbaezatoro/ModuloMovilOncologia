// En Jest no hay teléfono, se reemplaza expo-audio por una versión falsa
jest.mock('expo-audio', () => ({
  setAudioModeAsync: jest.fn().mockResolvedValue(undefined),
  createAudioPlayer: () => ({
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn().mockResolvedValue(undefined),
    setPlaybackRate: jest.fn(),
    setActiveForLockScreen: jest.fn(),
    remove: jest.fn(),
    addListener: jest.fn(),
  }),
  useAudioPlayer: jest.fn(),
  useAudioPlayerStatus: jest.fn().mockReturnValue({ playing: false, currentTime: 0, duration: 0 }),
}));
