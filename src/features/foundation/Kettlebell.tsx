import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

export function Kettlebell() {
  return (
    <View aria-hidden style={{ aspectRatio: 3 / 2 }}>
      <Svg width="100%" height="100%" viewBox="0 0 360 240">
        <Rect width="360" height="240" rx="24" fill="#004D3D" />
        <Circle cx="180" cy="121" r="106" fill="#006653" />
        <G fill="none" stroke="#62E3BF" strokeWidth="2" opacity={0.6}>
          {[0, 10, 20, 30].map(y => (
            <Path key={y} d="M0 180 Q145 180 212 96 T360 13" transform={`translate(0 ${y})`} />
          ))}
        </G>
        <Ellipse cx="182" cy="207" rx="94" ry="9" fill="#092821" />
        <Path d="M142 112 Q103 34 180 34 Q257 34 218 112"
          fill="none" stroke="#092821" strokeWidth="30" />
        <Path d="M135 107 Q98 31 180 31 Q249 31 212 107"
          fill="none" stroke="#62E3BF" strokeWidth="20" />
        <Path d="M126 70 Q122 27 180 27" fill="none" stroke="#DEFFF3" strokeWidth="4" strokeLinecap="round" />
        <Path d="M134 207 C78 167 98 81 180 81 C262 81 282 167 226 207Z" fill="#45C7A6" />
        <Path d="M134 207 C78 167 98 81 180 81 Q196 81 207 85 Q258 148 191 207Z" fill="#62E3BF" />
        <Path d="M116 148 Q117 111 156 96" fill="none" stroke="#DEFFF3" strokeWidth="6" strokeLinecap="round" />
        <Circle cx="180" cy="146" r="45" fill="#006653" />
        <Circle cx="177" cy="144" r="41" fill="#092821" />
        <Path d="M153 131 L178 117 H194 L182 171 H162 L170 138 L151 147Z" fill="#F6FAFB" />
      </Svg>
    </View>
  );
}
