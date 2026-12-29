import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Picture } from './kit';
import { BigPlate } from './plates';
import { c } from './theme';

/**
 * JK, large, cut on steel as on the website: the photo's white becomes the steel behind it, in the page's own greys. A phone too old for either
 * shows the photo as it is. No photo: the plate stands there.
 */
export function Portrait({ url, height, from = 26, style }: { url?: string | null; height: number; /** How far down the photo it is cut from (%): more when it stands low, so the chin stays in. */ from?: number; style?: StyleProp<ViewStyle> }) {
  const { width } = useWindowDimensions(), plate = Math.max(width * 0.95, height * 1.15);
  return (
    <View style={[{ height, backgroundColor: c.silver, overflow: 'hidden', isolation: 'isolate' }, style]}>
      {url ? <Picture url={url} from={from} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, mixBlendMode: 'multiply', filter: [{ grayscale: 1 }, { contrast: 1.14 }, { brightness: 1.07 }] }} />
        : <BigPlate size={plate} style={{ position: 'absolute', right: -plate * 0.22, top: (height - plate) / 2 }} />}
    </View>
  );
}
