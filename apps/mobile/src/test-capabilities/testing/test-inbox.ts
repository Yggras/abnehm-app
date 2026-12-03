import { deviceClock } from '../../clock/device-clock';
import { createAppTestClock } from '../clock';
import { createFaultController } from '../faults';
import { createTestInbox, type TestInboxOptions } from '../inbox';
import { createNotificationTestControl } from '../notifications';

/**
 * Eingang der Testfähigkeiten für Tests: neutrale Adapter für jede Fähigkeit, überschreibbar je Test. Eine neue
 * Fähigkeit bekommt ihren neutralen Adapter nur hier (Review zu #354).
 */
export function testInboxWith(options: Partial<TestInboxOptions> = {}) {
  return createTestInbox({
    faults: createFaultController(),
    clock: createAppTestClock(deviceClock),
    notifications: createNotificationTestControl(),
    deviceSuite: () => Promise.reject(new Error('nicht im Test')),
    health: { apply: () => Promise.resolve(null) },
    foodProducts: { apply: () => undefined },
    photos: { apply: () => undefined },
    logBox: { silence: () => undefined },
    ...options,
  });
}
