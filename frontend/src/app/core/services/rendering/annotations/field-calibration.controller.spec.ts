import { describe, expect, it } from 'vitest';
import { FieldCalibrationController } from './field-calibration.controller';

describe('FieldCalibrationController', () => {
  it('requires four points for preview and six for confirmation', () => {
    const controller = new FieldCalibrationController();
    const names = [
      'top-left-corner', 'top-right-corner', 'bottom-left-corner',
      'bottom-right-corner', 'halfway-top', 'halfway-bottom',
    ] as const;
    names.forEach((name, index) => {
      controller.setPoint(name, index * 10, index * 20);
      if (index === 2) expect(controller.canPreview()).toBe(false);
      if (index === 3) expect(controller.canPreview()).toBe(true);
    });
    expect(controller.canConfirm()).toBe(true);
  });

  it('moves the selected semantic point instead of creating another identity', () => {
    const controller = new FieldCalibrationController();
    controller.select('center-circle-left');
    expect(controller.setSelectedPoint(10, 20)).toBe(true);
    controller.setSelectedPoint(30, 40);
    expect(controller.count()).toBe(1);
    expect(controller.manualPoints()[0]).toEqual({ landmark: 'center-circle-left', x: 30, y: 40 });
  });

  it('rotates semantic identities without moving their image coordinates', () => {
    const controller = new FieldCalibrationController();
    controller.setPoint('top-left-corner', 12, 34);
    controller.select('top-left-corner');
    controller.rotate180();
    expect(controller.selected()).toBe('bottom-right-corner');
    expect(controller.manualPoints()).toEqual([{ landmark: 'bottom-right-corner', x: 12, y: 34 }]);
  });

  it('rotates the appended v2 extension landmarks without renumbering legacy points', () => {
    const controller = new FieldCalibrationController();
    controller.setPoint('left-penalty-area-top-extension', 20, 30);
    controller.setPoint('center-circle-left-top-extension', 40, 50);
    controller.rotate180();
    expect(controller.manualPoints()).toEqual([
      { landmark: 'right-penalty-area-bottom-extension', x: 20, y: 30 },
      { landmark: 'center-circle-right-bottom-extension', x: 40, y: 50 },
    ]);
  });
});

