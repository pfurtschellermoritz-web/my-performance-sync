import { align, text_style } from '@zos/ui'
import { px } from '@zos/utils'

export const COLORS = {
  BG_CARD: 0x1a1f2b,
  PRIMARY: 0x1d7dfa,
  PRIMARY_PRESS: 0x155ec0,
  SECONDARY: 0x2b3447,
  SECONDARY_PRESS: 0x3b4760,
  TEXT_PRIMARY: 0xffffff,
  TEXT_MUTED: 0x9aa6b2,
}

const BUTTON_X = px(56)
const BUTTON_W = px(368)
const BUTTON_H = px(58)

function button(y, text, primary) {
  return {
    x: BUTTON_X,
    y: px(y),
    w: BUTTON_W,
    h: BUTTON_H,
    radius: px(29),
    normal_color: primary ? COLORS.PRIMARY : COLORS.SECONDARY,
    press_color: primary ? COLORS.PRIMARY_PRESS : COLORS.SECONDARY_PRESS,
    color: COLORS.TEXT_PRIMARY,
    text_size: px(21),
    text,
  }
}

export const TITLE_STYLE = {
  x: px(50),
  y: px(42),
  w: px(380),
  h: px(40),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(28),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const STATUS_CARD_BG = {
  x: px(60),
  y: px(90),
  w: px(360),
  h: px(166),
  radius: px(20),
  color: COLORS.BG_CARD,
}

export const STATUS_TEXT_STYLE = {
  x: px(72),
  y: px(94),
  w: px(336),
  h: px(158),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(17),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.WRAP,
}

export const START_BUTTON = button(262, '1. Jetzt im Hintergrund', true)
export const ALARM_TEST_BUTTON = button(332, '2. Weckalarm in 2 Min', true)
export const DAILY_BUTTON = button(402, '3. Täglich an/aus', false)
export const MORNING_TIME_BUTTON = button(472, 'Morgenzeit ändern', false)
export const CLEAR_BUTTON = button(542, 'Protokoll leeren', false)

export const LOG_HEADER_STYLE = {
  x: px(44),
  y: px(616),
  w: px(392),
  h: px(34),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(22),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const LOG_CARD_BG = {
  x: px(44),
  y: px(656),
  w: px(392),
  h: px(460),
  radius: px(20),
  color: COLORS.BG_CARD,
}

export const LOG_TEXT_STYLE = {
  x: px(60),
  y: px(668),
  w: px(360),
  h: px(436),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(18),
  align_h: align.LEFT,
  align_v: align.TOP,
  text_style: text_style.WRAP,
}

export const BOTTOM_SPACER_STYLE = {
  x: px(0),
  y: px(1130),
  w: px(480),
  h: px(70),
  color: 0x000000,
}
