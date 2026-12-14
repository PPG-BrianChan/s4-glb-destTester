sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/m/Dialog",
    "sap/m/Button",
    "sap/m/library",
    "sap/m/Text",
    "sap/m/VBox",
    "sap/m/Label",
    "sap/ui/core/library",
], (Controller, Dialog, Button, mobileLibrary, Text, VBox, Label, coreLibrary) => {
    "use strict";

    var ButtonType = mobileLibrary.ButtonType;
    var DialogType = mobileLibrary.DialogType;
    var ValueState = coreLibrary.ValueState;

    return Controller.extend("s4glbdesttesterui.controller.MainView", {

        onInit() {
        },

        // Constructor settings treat "{...}" as binding syntax; setText keeps backend strings literal.
        _literalText(value) {
            return new Text().setText(value);
        },

        _buildResultContent(result) {
            var items = [];

            if (result.diagnosis) {
                items.push(new Label({ text: "Diagnosis:", design: "Bold" }));
                items.push(this._literalText(result.diagnosis));
            }

            if (result.httpStatus != null) {
                items.push(new Label({ text: "HTTP Status:", design: "Bold" }));
                items.push(this._literalText(String(result.httpStatus)));
            }

            if (result.contentType) {
                items.push(new Label({ text: "Content-Type:", design: "Bold" }));
                items.push(this._literalText(result.contentType));
            }

            if (result.location) {
                items.push(new Label({ text: "Redirect Location:", design: "Bold" }));
                items.push(this._literalText(result.location));
            }

            if (result.userInfo) {
                items.push(new Label({ text: "User Info:", design: "Bold" }));
                items.push(this._literalText(result.userInfo));
            }

            if (result.responsePreview) {
                items.push(new Label({ text: "Response Preview:", design: "Bold" }));
                items.push(this._literalText(result.responsePreview));
            }

            return new VBox({ items: items }).addStyleClass("sapUiSmallMargin");
        },

        async onPress(oEvent) {
            var model = this.getView().getModel("local");
            var value = model.getProperty("/destName");
            var mainModel = this.getView().getModel();

            var actionBinding = mainModel.bindContext("/destTester.test(...)");
            actionBinding.setParameter("destName", value);
            actionBinding.setParameter("path", model.getProperty("/path"));

            try {
                sap.ui.core.BusyIndicator.show();
                await actionBinding.invoke();
                const result = actionBinding.getBoundContext()?.getObject();
                sap.ui.core.BusyIndicator.hide();

                var isSuccess = result?.success === true;
                var title = isSuccess ? "Success" : "Connection Failed";
                var state = isSuccess ? ValueState.Success : ValueState.Error;
                var content = this._buildResultContent(result);

                // Always recreate dialog to show fresh content
                if (this._resultDialog) {
                    this._resultDialog.destroy();
                }
                this._resultDialog = new Dialog({
                    type: DialogType.Message,
                    title: title,
                    state: state,
                    content: content,
                    beginButton: new Button({
                        type: ButtonType.Emphasized,
                        text: "OK",
                        press: function () {
                            this._resultDialog.close();
                        }.bind(this)
                    })
                });
                this._resultDialog.open();
            }
            catch (error) {
                sap.ui.core.BusyIndicator.hide();
                console.error(error);

                if (this._resultDialog) {
                    this._resultDialog.destroy();
                }
                this._resultDialog = new Dialog({
                    type: DialogType.Message,
                    title: "Error",
                    state: ValueState.Error,
                    content: this._literalText("Request failed: " + error.message),
                    beginButton: new Button({
                        type: ButtonType.Emphasized,
                        text: "OK",
                        press: function () {
                            this._resultDialog.close();
                        }.bind(this)
                    })
                });
                this._resultDialog.open();
            }
        }
    });
});