// Must be first: provides crypto.getRandomValues on React Native (used for seeds, keys, nonces).
import 'react-native-get-random-values';
import { registerRootComponent } from 'expo';

import App from './App';

registerRootComponent(App);
