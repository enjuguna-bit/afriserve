package com.afriserve.loanofficer.data.network.api

import com.afriserve.loanofficer.data.network.dto.DocumentUploadResponse
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.Part

interface UploadApi {
    @Multipart
    @POST("/api/uploads/client-document")
    suspend fun uploadClientDocument(
        @Part("clientId") clientId: RequestBody,
        @Part("documentType") documentType: RequestBody,
        @Part file: MultipartBody.Part,
    ): DocumentUploadResponse
}
