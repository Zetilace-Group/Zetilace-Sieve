import { StatusBar } from "expo-status-bar";
import { Text, View } from "react-native";
import { formatPlatform } from "./src/legacy-flow";
import { platformName } from "./src/platform-name";

export default function App() {
  const label = formatPlatform({ name: platformName, native: true });

  return (
    <View>
      <Text>{label}</Text>
      <StatusBar style="auto" />
    </View>
  );
}
