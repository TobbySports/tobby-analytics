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

  it('empieza con los puntos de la calibración actual y los suelta al tener seis propios', () => {
    const controller = new FieldCalibrationController();
    const names = ['top-left-corner', 'left-penalty-area-goal-line-top', 'left-goal-area-goal-line-top', 'left-goal-area-goal-line-bottom', 'left-penalty-area-goal-line-bottom', 'bottom-left-corner', 'left-penalty-spot'] as const;
    controller.begin(null, names.map((landmark, i) => ({ landmark, x: i, y: 0 })));
    expect(controller.canConfirm()).toBe(true);
    controller.select(names[0]);
    for (let i = 0; i < 5; i++) {
      controller.setSelectedPoint(100 + i, 5);
      controller.selectNext();
    }
    // Cinco propios y dos sugeridos: todavía se guardan juntos.
    expect(controller.manualPoints().filter((point) => point.y === 5)).toHaveLength(5);
    expect(controller.count()).toBe(7);
    controller.setSelectedPoint(105, 5);
    expect(controller.manualPoints()).toHaveLength(6);
    expect(controller.manualPoints().every((point) => point.y === 5)).toBe(true);
    expect(controller.points().has('left-penalty-spot')).toBe(false);
  });

  it('gira y quita también los puntos sugeridos', () => {
    const controller = new FieldCalibrationController();
    controller.begin(null, [{ landmark: 'top-left-corner', x: 1, y: 2 }, { landmark: 'halfway-top', x: 3, y: 4 }]);
    controller.rotate180();
    controller.remove('halfway-bottom');
    expect(controller.manualPoints()).toEqual([{ landmark: 'bottom-right-corner', x: 1, y: 2 }]);
  });

  it('pasa a la siguiente referencia que se ve en la imagen', () => {
    const controller = new FieldCalibrationController();
    controller.begin(null, [{ landmark: 'halfway-top', x: 3, y: 4 }]);
    controller.select('top-left-corner');
    controller.selectNext();
    expect(controller.selected()).toBe('halfway-top');
    controller.setSelectedPoint(3, 5);
    controller.selectNext();
    expect(controller.selected()).toBe('center-circle-top');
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

