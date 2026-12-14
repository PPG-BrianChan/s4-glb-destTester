service destTester{
    action test(destName:String, path:String) returns {
        success         : Boolean;
        message         : String;
        httpStatus      : Integer;
        contentType     : String;
        location        : String;
        diagnosis       : String;
        userInfo        : String;
        responsePreview : String;
    }
}