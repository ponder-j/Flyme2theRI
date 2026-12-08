import volumeX from 'lucide-static/icons/volume-x.svg?raw';
import volume2 from 'lucide-static/icons/volume-2.svg?raw';
import circleHelp from 'lucide-static/icons/circle-help.svg?raw';
import timer from 'lucide-static/icons/timer.svg?raw';
import flagTriangleRight from 'lucide-static/icons/flag-triangle-right.svg?raw';
import sun from 'lucide-static/icons/sun.svg?raw';
import layers2 from 'lucide-static/icons/layers-2.svg?raw';
import maximize from 'lucide-static/icons/maximize.svg?raw';
import minimize from 'lucide-static/icons/minimize.svg?raw';
import navigation2 from 'lucide-static/icons/navigation-2.svg?raw';
import gauge from 'lucide-static/icons/gauge.svg?raw';
import scanLine from 'lucide-static/icons/scan-line.svg?raw';
import keyboard from 'lucide-static/icons/keyboard.svg?raw';
import slidersHorizontal from 'lucide-static/icons/sliders-horizontal.svg?raw';
import play from 'lucide-static/icons/play.svg?raw';
import arrowUpRight from 'lucide-static/icons/arrow-up-right.svg?raw';
import feather from 'lucide-static/icons/feather.svg?raw';
import gamepad2 from 'lucide-static/icons/gamepad-2.svg?raw';
import arrowRight from 'lucide-static/icons/arrow-right.svg?raw';
import arrowLeft from 'lucide-static/icons/arrow-left.svg?raw';
import x from 'lucide-static/icons/x.svg?raw';
import pause from 'lucide-static/icons/pause.svg?raw';
import rotateCcw from 'lucide-static/icons/rotate-ccw.svg?raw';
import bike from 'lucide-static/icons/bike.svg?raw';
import zap from 'lucide-static/icons/zap.svg?raw';
import map from 'lucide-static/icons/map.svg?raw';
import check from 'lucide-static/icons/check.svg?raw';
import footprints from 'lucide-static/icons/footprints.svg?raw';
import trophy from 'lucide-static/icons/trophy.svg?raw';
import eye from 'lucide-static/icons/eye.svg?raw';
import moon from 'lucide-static/icons/moon.svg?raw';

const shapes = {
  'volume-x': volumeX,
  'volume-2': volume2,
  'circle-help': circleHelp,
  'timer': timer,
  'flag-triangle-right': flagTriangleRight,
  'sun': sun,
  'layers-2': layers2,
  'maximize': maximize,
  'minimize': minimize,
  'navigation-2': navigation2,
  'gauge': gauge,
  'scan-line': scanLine,
  'keyboard': keyboard,
  'sliders-horizontal': slidersHorizontal,
  'play': play,
  'arrow-up-right': arrowUpRight,
  'feather': feather,
  'gamepad-2': gamepad2,
  'arrow-right': arrowRight,
  'arrow-left': arrowLeft,
  'x': x,
  'pause': pause,
  'rotate-ccw': rotateCcw,
  'bike': bike,
  'zap': zap,
  'map': map,
  'check': check,
  'footprints': footprints,
  'trophy': trophy,
  'eye': eye,
  'moon': moon,
};

export function icon(name) {
  return shapes[name].replace('<svg', `<svg data-icon="${name}" aria-hidden="true" focusable="false"`);
}

export function fillIcons(root = document) {
  for (const placeholder of root.querySelectorAll('i[data-icon]')) {
    placeholder.outerHTML = icon(placeholder.dataset.icon);
  }
}
