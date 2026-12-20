import { StyleSheet } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import React from "react";
import TitleBar from "./TitleBar";
import GarageItemContainer from "./GarageItemContainer";

// Android 15+ draws apps edge-to-edge, so the status bar no longer takes a background colour.
// The safe-area view keeps the title bar below it; the top inset shows the title bar's colour.
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.container} edges={["top", "left", "right"]}>
        <TitleBar />
        <GarageItemContainer />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#1B8E99",
  },
});
